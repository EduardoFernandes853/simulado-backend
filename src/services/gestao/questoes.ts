import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { LETRAS } from '../../contracts';
import type { FiltroQuestoes, QuestaoAtualizar, QuestaoInput, RelatorioLote } from '../../contracts';
import { chaveEnunciado, indexarTaxonomia, validarLote } from '../../domain/gestao/importacao';
import { classificarEdicao, podeSalvarEdicao, validarParaAtivar } from '../../domain/gestao/questao';
import type { QuestaoEditavel } from '../../domain/gestao/questao';
import { resumirTexto } from '../../domain/gestao/texto';
import { ErroHttp } from '../../middleware/erros';
import { prisma } from '../../prisma';
import { auditar } from './auditoria';

// "Usada" = tem respostas OU está em simulado que já saiu de rascunho.
const contagemDeUso = {
  select: { respostas: true, simulados: { where: { simulado: { status: { not: 'RASCUNHO' as const } } } } },
} as const;

const incluirLista = {
  topico: { include: { disciplina: true } },
  _count: contagemDeUso,
} satisfies Prisma.QuestaoInclude;

const incluirDetalhe = {
  topico: { include: { disciplina: true } },
  alternativas: { orderBy: { letra: 'asc' } },
  gabarito: true,
  _count: contagemDeUso,
} satisfies Prisma.QuestaoInclude;

type QuestaoLista = Prisma.QuestaoGetPayload<{ include: typeof incluirLista }>;
type QuestaoCompleta = Prisma.QuestaoGetPayload<{ include: typeof incluirDetalhe }>;

const estaUsada = (q: { _count: { respostas: number; simulados: number } }) =>
  q._count.respostas > 0 || q._count.simulados > 0;
const naoEncontrada = () => new ErroHttp(404, 'Questão não encontrada.');

function paraResumo(q: QuestaoLista) {
  return {
    id: q.id,
    topicoId: q.topicoId,
    disciplina: q.topico.disciplina.nome,
    topico: q.topico.nome,
    dificuldade: q.dificuldade,
    status: q.status,
    enunciadoResumo: resumirTexto(q.enunciado),
    fonte: q.fonte ?? null,
    usada: estaUsada(q),
    versao: q.versao,
    atualizadoEm: q.atualizadoEm.toISOString(),
  };
}

// Só o detalhe traz a letra correta e a justificativa.
function paraDetalhe(q: QuestaoCompleta) {
  return {
    id: q.id,
    topicoId: q.topicoId,
    disciplina: q.topico.disciplina.nome,
    topico: q.topico.nome,
    dificuldade: q.dificuldade,
    status: q.status,
    fonte: q.fonte ?? null,
    usada: estaUsada(q),
    versao: q.versao,
    atualizadoEm: q.atualizadoEm.toISOString(),
    enunciado: q.enunciado,
    alternativas: q.alternativas.map((a) => ({ letra: a.letra, texto: a.texto })),
    correta: q.gabarito!.alternativaCorreta,
    justificativa: q.gabarito!.justificativa ?? null,
    origemId: q.origemId ?? null,
    emSimuladosPublicados: q._count.simulados,
  };
}

const doBanco = (q: QuestaoCompleta): QuestaoEditavel => ({
  topicoId: q.topicoId,
  dificuldade: q.dificuldade,
  enunciado: q.enunciado,
  alternativas: q.alternativas.map((a) => a.texto),
  correta: q.gabarito?.alternativaCorreta ?? '',
  justificativa: q.gabarito?.justificativa ?? null,
  fonte: q.fonte,
});

const daEntrada = (d: QuestaoInput): QuestaoEditavel => ({
  topicoId: d.topicoId,
  dificuldade: d.dificuldade,
  enunciado: d.enunciado,
  alternativas: d.alternativas,
  correta: d.correta,
  justificativa: d.justificativa ?? null,
  fonte: d.fonte ?? null,
});

const instantaneo = (q: QuestaoEditavel) => ({
  topicoId: q.topicoId,
  dificuldade: q.dificuldade,
  enunciado: q.enunciado,
  alternativas: q.alternativas,
  correta: q.correta,
  justificativa: q.justificativa ?? null,
  fonte: q.fonte ?? null,
});

export async function listarQuestoes(f: FiltroQuestoes) {
  const where: Prisma.QuestaoWhereInput = {
    status: f.status ?? { not: 'ARQUIVADA' as const },
    ...(f.topicoId && { topicoId: f.topicoId }),
    ...(f.disciplinaId && { topico: { disciplinaId: f.disciplinaId } }),
    ...(f.dificuldade && { dificuldade: f.dificuldade }),
    ...(f.q && { enunciado: { contains: f.q, mode: 'insensitive' as const } }),
  };

  const [total, itens] = await prisma.$transaction([
    prisma.questao.count({ where }),
    prisma.questao.findMany({
      where,
      include: incluirLista,
      orderBy: [{ atualizadoEm: 'desc' }, { id: 'asc' }],
      skip: (f.pagina - 1) * f.limite,
      take: f.limite,
    }),
  ]);

  return { itens: itens.map(paraResumo), total, pagina: f.pagina, limite: f.limite };
}

export async function obterQuestao(id: string) {
  const q = await prisma.questao.findUnique({ where: { id }, include: incluirDetalhe });
  if (!q || !q.gabarito) throw naoEncontrada();
  return paraDetalhe(q);
}

export async function criarQuestao(d: QuestaoInput, atorId: string) {
  const id = await prisma.$transaction(async (tx) => {
    if (!(await tx.topico.findUnique({ where: { id: d.topicoId } }))) {
      throw new ErroHttp(404, 'Tópico não encontrado.');
    }
    const q = await tx.questao.create({
      data: {
        enunciado: d.enunciado,
        dificuldade: d.dificuldade,
        topicoId: d.topicoId,
        fonte: d.fonte ?? null,
        criadoPorId: atorId,
        atualizadoPorId: atorId,
        alternativas: { create: d.alternativas.map((texto, i) => ({ letra: LETRAS[i], texto })) },
        gabarito: { create: { alternativaCorreta: d.correta, justificativa: d.justificativa ?? null } },
      },
    });
    await auditar(tx, atorId, 'QUESTAO_CRIADA', 'questao', q.id, {
      topicoId: d.topicoId,
      dificuldade: d.dificuldade,
    });
    return q.id;
  });
  return obterQuestao(id);
}

/** PUT: o conteúdo enviado substitui o atual (justificativa ou fonte ausentes são apagadas). */
export async function atualizarQuestao(id: string, d: QuestaoAtualizar, atorId: string) {
  await prisma.$transaction(async (tx) => {
    const atual = await tx.questao.findUnique({ where: { id }, include: incluirDetalhe });
    if (!atual || !atual.gabarito) throw naoEncontrada();
    if (atual.status === 'ARQUIVADA') {
      throw new ErroHttp(409, 'Questão arquivada não pode ser editada. Desarquive ou duplique.', 'ARQUIVADA');
    }

    const desatualizada = () =>
      new ErroHttp(
        409,
        'Esta questão foi alterada por outra pessoa. Recarregue para ver a versão atual.',
        'VERSAO_DESATUALIZADA',
      );
    if (atual.versao !== d.versao) throw desatualizada();

    const antes = doBanco(atual);
    const depois = daEntrada(d);
    const tipo = classificarEdicao(antes, depois);
    const decisao = podeSalvarEdicao(tipo, { usada: estaUsada(atual) }, d.confirmacaoEditorial === true);
    if (!decisao.ok) throw new ErroHttp(409, decisao.motivo, decisao.codigo);
    if (tipo === 'nenhuma') return;

    if (d.topicoId !== atual.topicoId && !(await tx.topico.findUnique({ where: { id: d.topicoId } }))) {
      throw new ErroHttp(404, 'Tópico não encontrado.');
    }

    // Trava otimista: duas edições com a mesma versão não passam as duas.
    const gravado = await tx.questao.updateMany({
      where: { id, versao: atual.versao },
      data: {
        enunciado: d.enunciado,
        dificuldade: d.dificuldade,
        topicoId: d.topicoId,
        fonte: d.fonte ?? null,
        atualizadoPorId: atorId,
        atualizadoEm: new Date(),
        versao: { increment: 1 },
      },
    });
    if (gravado.count !== 1) throw desatualizada();

    await tx.alternativa.deleteMany({ where: { questaoId: id } }); // as respostas guardam só a letra
    await tx.alternativa.createMany({
      data: d.alternativas.map((texto, i) => ({ questaoId: id, letra: LETRAS[i], texto })),
    });
    await tx.gabarito.update({
      where: { questaoId: id },
      data: { alternativaCorreta: d.correta, justificativa: d.justificativa ?? null },
    });

    if (decisao.auditar) {
      const acao = antes.correta !== depois.correta ? 'GABARITO_ALTERADO' : 'QUESTAO_EDITADA';
      await auditar(tx, atorId, acao, 'questao', id, {
        tipo,
        antes: instantaneo(antes),
        depois: instantaneo(depois),
      });
    }
  });
  return obterQuestao(id);
}

export async function duplicarQuestao(id: string, atorId: string) {
  const novoId = await prisma.$transaction(async (tx) => {
    const o = await tx.questao.findUnique({
      where: { id },
      include: { alternativas: { orderBy: { letra: 'asc' } }, gabarito: true },
    });
    if (!o || !o.gabarito) throw naoEncontrada();
    const copia = await tx.questao.create({
      data: {
        enunciado: o.enunciado,
        dificuldade: o.dificuldade,
        topicoId: o.topicoId,
        fonte: o.fonte,
        origemId: o.id,
        criadoPorId: atorId,
        atualizadoPorId: atorId,
        alternativas: { create: o.alternativas.map((a) => ({ letra: a.letra, texto: a.texto })) },
        gabarito: {
          create: { alternativaCorreta: o.gabarito.alternativaCorreta, justificativa: o.gabarito.justificativa },
        },
      },
    });
    await auditar(tx, atorId, 'QUESTAO_DUPLICADA', 'questao', copia.id, { origemId: o.id });
    return copia.id;
  });
  return obterQuestao(novoId);
}

export async function arquivarQuestao(id: string, atorId: string) {
  await prisma.$transaction(async (tx) => {
    const q = await tx.questao.findUnique({ where: { id }, select: { status: true } });
    if (!q) throw naoEncontrada();
    if (q.status === 'ARQUIVADA') return;
    await tx.questao.update({ where: { id }, data: { status: 'ARQUIVADA', atualizadoPorId: atorId } });
    await auditar(tx, atorId, 'QUESTAO_ARQUIVADA', 'questao', id);
  });
  return obterQuestao(id);
}

export async function desarquivarQuestao(id: string, atorId: string) {
  await prisma.$transaction(async (tx) => {
    const q = await tx.questao.findUnique({ where: { id }, include: incluirDetalhe });
    if (!q || !q.gabarito) throw naoEncontrada();
    if (q.status !== 'ARQUIVADA') return;
    const problemas = validarParaAtivar(doBanco(q));
    if (problemas.length > 0) {
      throw new ErroHttp(409, `A questão não pode voltar a ficar ativa: ${problemas.join(' ')}`, 'INVALIDA');
    }
    await tx.questao.update({ where: { id }, data: { status: 'ATIVA', atualizadoPorId: atorId } });
    await auditar(tx, atorId, 'QUESTAO_DESARQUIVADA', 'questao', id);
  });
  return obterQuestao(id);
}

export async function excluirQuestao(id: string, atorId: string) {
  await prisma.$transaction(async (tx) => {
    const q = await tx.questao.findUnique({
      where: { id },
      select: { enunciado: true, topicoId: true, _count: { select: { respostas: true, simulados: true } } }, // qualquer simulado, até rascunho
    });
    if (!q) throw naoEncontrada();
    if (q._count.respostas > 0 || q._count.simulados > 0) {
      throw new ErroHttp(409, 'Esta questão já foi usada. Arquive-a em vez de excluir.', 'EM_USO');
    }
    await tx.questao.delete({ where: { id } });
    await auditar(tx, atorId, 'QUESTAO_EXCLUIDA', 'questao', id, {
      topicoId: q.topicoId,
      enunciadoResumo: resumirTexto(q.enunciado),
    });
  });
}

/**
 * Valida o lote inteiro; só grava (tudo ou nada) se não houver nenhum erro e não for simulação.
 * A checagem de repetição carrega os enunciados do banco: serve para bancos de milhares de questões.
 */
export async function importarLote(
  linhas: unknown[],
  simular: boolean,
  atorId: string,
): Promise<{ relatorio: RelatorioLote; gravou: boolean }> {
  const disciplinas = await prisma.disciplina.findMany({ include: { topicos: true } });
  const indice = indexarTaxonomia(
    disciplinas.map((d) => ({
      id: d.id,
      nome: d.nome,
      topicos: d.topicos.map((t) => ({ id: t.id, nome: t.nome })),
    })),
  );
  const existentes = await prisma.questao.findMany({
    where: { status: { not: 'ARQUIVADA' } },
    select: { topicoId: true, enunciado: true },
  });
  const jaExistem = new Set(existentes.map((e) => `${e.topicoId}|${chaveEnunciado(e.enunciado)}`));
  const { validas, erros } = validarLote(linhas, indice, jaExistem);
  const relatorio: RelatorioLote = { simulacao: simular, total: linhas.length, validas: validas.length, erros };

  if (simular || erros.length > 0) return { relatorio, gravou: false };

  const lote = randomUUID();
  const ids = validas.map(() => randomUUID());

  await prisma.$transaction(async (tx) => {
    // createMany com ids gerados aqui: poucas idas ao banco, mesmo com 100 questões
    await tx.questao.createMany({
      data: validas.map((v, i) => ({
        id: ids[i],
        enunciado: v.enunciado,
        dificuldade: v.dificuldade,
        topicoId: v.topicoId,
        fonte: v.fonte ?? null,
        criadoPorId: atorId,
        atualizadoPorId: atorId,
      })),
    });
    await tx.alternativa.createMany({
      data: validas.flatMap((v, i) =>
        v.alternativas.map((texto, k) => ({ questaoId: ids[i], letra: LETRAS[k], texto })),
      ),
    });
    await tx.gabarito.createMany({
      data: validas.map((v, i) => ({
        questaoId: ids[i],
        alternativaCorreta: v.correta,
        justificativa: v.justificativa ?? null,
      })),
    });
    await auditar(tx, atorId, 'QUESTOES_IMPORTADAS', 'lote', lote, { total: ids.length, questaoIds: ids });
  });

  return { relatorio: { ...relatorio, criadas: ids.length }, gravou: true };
}