import type { Prisma } from '@prisma/client';
import type { FiltroSimulados, SimuladoAtualizar, SimuladoInput } from '../../contracts';
import {
  alteracoesDoSimulado,
  camposNaoEditaveis,
  camposTravadosPara,
  podeTransicionar,
  tituloDaCopia,
  validarPublicacao,
} from '../../domain/gestao/simulado';
import type { AcaoSimulado, CampoSimulado, SimuladoEditavel, StatusSimulado } from '../../domain/gestao/simulado';
import { resumirTexto } from '../../domain/gestao/texto';
import { ErroHttp } from '../../middleware/erros';
import { prisma } from '../../prisma';
import { auditar } from './auditoria';
import type { Tx } from './auditoria';

const ROTULOS: Record<CampoSimulado, string> = {
  titulo: 'título',
  descricao: 'descrição',
  duracaoMin: 'duração',
  abreEm: 'abertura',
  fechaEm: 'fechamento',
  maxTentativas: 'limite de tentativas',
  revisao: 'política de revisão',
  questaoIds: 'composição',
};

const incluirDetalhe = {
  _count: { select: { questoes: true, tentativas: true } },
  questoes: {
    orderBy: { ordem: 'asc' },
    // sem gabarito: só o necessário para a lista da composição
    include: {
      questao: {
        select: {
          id: true,
          enunciado: true,
          dificuldade: true,
          status: true,
          topico: { include: { disciplina: true } },
        },
      },
    },
  },
} satisfies Prisma.SimuladoInclude;

type SimuladoCompleto = Prisma.SimuladoGetPayload<{ include: typeof incluirDetalhe }>;

const naoEncontrado = () => new ErroHttp(404, 'Simulado não encontrado.');
const iso = (d: Date | null) => d?.toISOString() ?? null;
const statusLegado = (status: StatusSimulado) => ({ status, publicado: status === 'PUBLICADO' }); // "publicado" sai na migração de contração

function paraResumo(
  s: Prisma.SimuladoGetPayload<{ include: { _count: { select: { questoes: true; tentativas: true } } } }>,
) {
  return {
    id: s.id,
    titulo: s.titulo,
    status: s.status,
    duracaoMin: s.duracaoMin,
    totalQuestoes: s._count.questoes,
    abreEm: iso(s.abreEm),
    fechaEm: iso(s.fechaEm),
    maxTentativas: s.maxTentativas,
    revisao: s.revisao,
    tentativas: s._count.tentativas,
    atualizadoEm: s.atualizadoEm.toISOString(),
  };
}

function paraDetalhe(s: SimuladoCompleto) {
  return {
    ...paraResumo(s),
    descricao: s.descricao,
    questoes: s.questoes.map((sq) => ({
      id: sq.questao.id,
      ordem: sq.ordem,
      disciplina: sq.questao.topico.disciplina.nome,
      topico: sq.questao.topico.nome,
      dificuldade: sq.questao.dificuldade,
      status: sq.questao.status,
      enunciadoResumo: resumirTexto(sq.questao.enunciado),
    })),
    camposTravados: camposTravadosPara(s.status),
  };
}

const doBanco = (s: SimuladoCompleto): SimuladoEditavel => ({
  titulo: s.titulo,
  descricao: s.descricao,
  duracaoMin: s.duracaoMin,
  abreEm: s.abreEm,
  fechaEm: s.fechaEm,
  maxTentativas: s.maxTentativas,
  revisao: s.revisao,
  questaoIds: s.questoes.map((q) => q.questaoId),
});

const daEntrada = (d: SimuladoInput): SimuladoEditavel => ({
  titulo: d.titulo,
  descricao: d.descricao ?? null,
  duracaoMin: d.duracaoMin,
  abreEm: d.abreEm ? new Date(d.abreEm) : null,
  fechaEm: d.fechaEm ? new Date(d.fechaEm) : null,
  maxTentativas: d.maxTentativas ?? null,
  revisao: d.revisao,
  questaoIds: d.questaoIds,
});

const instantaneo = (e: SimuladoEditavel, campos: CampoSimulado[]) =>
  Object.fromEntries(
    campos.map((c) => {
      const v = e[c];
      return [c, v instanceof Date ? v.toISOString() : (v ?? null)];
    }),
  );

async function exigirQuestoesExistentes(tx: Tx, ids: string[]) {
  if (ids.length > 0 && (await tx.questao.count({ where: { id: { in: ids } } })) !== ids.length) {
    throw new ErroHttp(400, 'Há questões que não existem.', 'QUESTAO_INEXISTENTE');
  }
}

export async function listarSimulados(f: FiltroSimulados) {
  const where: Prisma.SimuladoWhereInput = {
    status: f.status ?? { not: 'ARQUIVADO' as const },
    ...(f.q && { titulo: { contains: f.q, mode: 'insensitive' as const } }),
  };

  const [total, itens] = await prisma.$transaction([
    prisma.simulado.count({ where }),
    prisma.simulado.findMany({
      where,
      orderBy: [{ atualizadoEm: 'desc' }, { id: 'asc' }],
      skip: (f.pagina - 1) * f.limite,
      take: f.limite,
      include: { _count: { select: { questoes: true, tentativas: true } } },
    }),
  ]);

  return { itens: itens.map(paraResumo), total, pagina: f.pagina, limite: f.limite };
}

export async function obterSimulado(id: string) {
  const s = await prisma.simulado.findUnique({ where: { id }, include: incluirDetalhe });
  if (!s) throw naoEncontrado();
  return paraDetalhe(s);
}

export async function criarSimulado(d: SimuladoInput, atorId: string) {
  const e = daEntrada(d);
  const id = await prisma.$transaction(async (tx) => {
    await exigirQuestoesExistentes(tx, d.questaoIds);
    const s = await tx.simulado.create({
      data: {
        titulo: e.titulo,
        descricao: e.descricao,
        duracaoMin: e.duracaoMin,
        abreEm: e.abreEm,
        fechaEm: e.fechaEm,
        maxTentativas: e.maxTentativas,
        revisao: e.revisao,
        criadoPorId: atorId,
        ...statusLegado('RASCUNHO'),
        questoes: { create: d.questaoIds.map((questaoId, i) => ({ questaoId, ordem: i + 1 })) },
      },
    });
    await auditar(tx, atorId, 'SIMULADO_CRIADO', 'simulado', s.id, { totalQuestoes: d.questaoIds.length });
    return s.id;
  });
  return obterSimulado(id);
}

/** PUT: o conteúdo enviado substitui o atual. O atualizadoEm lido na tela é a trava de edição simultânea. */
export async function atualizarSimulado(id: string, d: SimuladoAtualizar, atorId: string) {
  await prisma.$transaction(async (tx) => {
    const atual = await tx.simulado.findUnique({ where: { id }, include: incluirDetalhe });
    if (!atual) throw naoEncontrado();

    const desatualizado = () =>
      new ErroHttp(
        409,
        'Este simulado foi alterado por outra pessoa. Recarregue para ver a versão atual.',
        'VERSAO_DESATUALIZADA',
      );
    if (atual.atualizadoEm.getTime() !== new Date(d.atualizadoEm).getTime()) throw desatualizado();

    const antes = doBanco(atual);
    const depois = daEntrada(d);
    const alteradas = alteracoesDoSimulado(antes, depois);
    if (alteradas.length === 0) return;

    const travados = camposNaoEditaveis(atual.status, alteradas);
    if (travados.length > 0) {
      throw new ErroHttp(
        409,
        `Neste estado do simulado não é possível mudar: ${travados.map((c) => ROTULOS[c]).join(', ')}.`,
        'CAMPO_TRAVADO',
        { camposTravados: travados },
      );
    }

    if (alteradas.includes('questaoIds')) await exigirQuestoesExistentes(tx, depois.questaoIds);

    const gravado = await tx.simulado.updateMany({
      where: { id, atualizadoEm: atual.atualizadoEm },
      data: {
        titulo: depois.titulo,
        descricao: depois.descricao,
        duracaoMin: depois.duracaoMin,
        abreEm: depois.abreEm,
        fechaEm: depois.fechaEm,
        maxTentativas: depois.maxTentativas,
        revisao: depois.revisao,
        atualizadoEm: new Date(),
      },
    });
    if (gravado.count !== 1) throw desatualizado();

    if (alteradas.includes('questaoIds')) {
      await tx.simuladoQuestao.deleteMany({ where: { simuladoId: id } });
      await tx.simuladoQuestao.createMany({
        data: depois.questaoIds.map((questaoId, i) => ({ simuladoId: id, questaoId, ordem: i + 1 })),
      });
    }

    if (atual.status !== 'RASCUNHO') {
      await auditar(tx, atorId, 'SIMULADO_EDITADO', 'simulado', id, {
        campos: alteradas,
        antes: instantaneo(antes, alteradas),
        depois: instantaneo(depois, alteradas),
      });
    }
  });
  return obterSimulado(id);
}

export async function publicarSimulado(id: string, atorId: string, agora: Date = new Date()) {
  await prisma.$transaction(async (tx) => {
    const s = await tx.simulado.findUnique({
      where: { id },
      include: {
        questoes: { orderBy: { ordem: 'asc' }, include: { questao: { select: { id: true, status: true } } } },
      },
    });
    if (!s) throw naoEncontrado();

    const t = podeTransicionar(s.status, 'publicar');
    if (!t.ok) throw new ErroHttp(409, t.motivo, 'TRANSICAO_INVALIDA');

    const problemas = validarPublicacao(
      {
        duracaoMin: s.duracaoMin,
        abreEm: s.abreEm,
        fechaEm: s.fechaEm,
        questoes: s.questoes.map((q) => ({ id: q.questao.id, status: q.questao.status })),
      },
      agora,
    );
    if (problemas.length > 0) {
      throw new ErroHttp(422, 'O simulado ainda não pode ser publicado.', 'PUBLICACAO_INVALIDA', { problemas });
    }

    const r = await tx.simulado.updateMany({
      where: { id, status: 'RASCUNHO' },
      data: { ...statusLegado('PUBLICADO'), atualizadoEm: new Date() },
    });
    if (r.count !== 1) throw new ErroHttp(409, 'O simulado mudou de estado. Recarregue.', 'TRANSICAO_INVALIDA');

    await auditar(tx, atorId, 'SIMULADO_PUBLICADO', 'simulado', id, { totalQuestoes: s.questoes.length });
  });
  return obterSimulado(id);
}

async function transicionar(id: string, acao: Exclude<AcaoSimulado, 'publicar'>, atorId: string) {
  await prisma.$transaction(async (tx) => {
    const s = await tx.simulado.findUnique({ where: { id }, select: { status: true } });
    if (!s) throw naoEncontrado();

    const t = podeTransicionar(s.status, acao);
    if (!t.ok) throw new ErroHttp(409, t.motivo, 'TRANSICAO_INVALIDA');

    const r = await tx.simulado.updateMany({
      where: { id, status: s.status },
      data: { ...statusLegado(t.para), atualizadoEm: new Date() },
    });
    if (r.count !== 1) throw new ErroHttp(409, 'O simulado mudou de estado. Recarregue.', 'TRANSICAO_INVALIDA');

    await auditar(tx, atorId, acao === 'encerrar' ? 'SIMULADO_ENCERRADO' : 'SIMULADO_ARQUIVADO', 'simulado', id, {
      de: s.status,
    });
  });
  return obterSimulado(id);
}

export const encerrarSimulado = (id: string, atorId: string) => transicionar(id, 'encerrar', atorId);
export const arquivarSimulado = (id: string, atorId: string) => transicionar(id, 'arquivar', atorId);

export async function duplicarSimulado(id: string, atorId: string) {
  const novoId = await prisma.$transaction(async (tx) => {
    const o = await tx.simulado.findUnique({ where: { id }, include: { questoes: { orderBy: { ordem: 'asc' } } } });
    if (!o) throw naoEncontrado();

    const copia = await tx.simulado.create({
      data: {
        titulo: tituloDaCopia(o.titulo),
        descricao: o.descricao,
        duracaoMin: o.duracaoMin,
        maxTentativas: o.maxTentativas,
        revisao: o.revisao,
        criadoPorId: atorId,
        ...statusLegado('RASCUNHO'), // sem datas: uma janela antiga não deve vir junto
        questoes: { create: o.questoes.map((q, i) => ({ questaoId: q.questaoId, ordem: i + 1 })) },
      },
    });
    await auditar(tx, atorId, 'SIMULADO_DUPLICADO', 'simulado', copia.id, { origemId: o.id });
    return copia.id;
  });
  return obterSimulado(novoId);
}

export async function excluirSimulado(id: string, atorId: string) {
  await prisma.$transaction(async (tx) => {
    const s = await tx.simulado.findUnique({
      where: { id },
      select: { titulo: true, status: true, _count: { select: { tentativas: true } } },
    });
    if (!s) throw naoEncontrado();

    // A cascata apagaria as tentativas dos alunos: com tentativas, só arquivar.
    if (s._count.tentativas > 0) {
      throw new ErroHttp(
        409,
        'Este simulado já tem tentativas de alunos. Arquive-o em vez de excluir.',
        'EM_USO',
      );
    }

    await tx.simulado.delete({ where: { id } });
    await auditar(tx, atorId, 'SIMULADO_EXCLUIDO', 'simulado', id, { titulo: s.titulo, status: s.status });
  });
}