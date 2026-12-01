import type { IniciarTentativaResposta, SimuladoResumo } from '../contracts';
import {
  calcularPrazo,
  podeIniciarTentativa,
  revisaoLiberada,
  situacaoParaAluno,
} from '../domain/gestao/simulado';
import type { ResultadoInicio, SimuladoRegras } from '../domain/gestao/simulado';
import { limiteDeExpiracao, segundosRestantes } from '../domain/prazo';
import { ErroHttp } from '../middleware/erros';
import { prisma } from '../prisma';

type MapaRevisao = Map<string, boolean>;
type ResultadoInicioTx =
  | { ok: true; retomada: boolean; resposta: IniciarTentativaResposta }
  | { ok: false; erro: ErroHttp };

const regrasDe = (s: SimuladoRegras): SimuladoRegras => ({
  status: s.status,
  duracaoMin: s.duracaoMin,
  abreEm: s.abreEm,
  fechaEm: s.fechaEm,
  maxTentativas: s.maxTentativas,
  revisao: s.revisao,
});

export async function listarSimuladosDoAluno(alunoId: string, agora: Date = new Date()): Promise<SimuladoResumo[]> {
  const simulados = await prisma.simulado.findMany({
    where: { status: 'PUBLICADO', OR: [{ fechaEm: null }, { fechaEm: { gt: agora } }] },
    orderBy: [{ criadoEm: 'desc' }, { id: 'asc' }],
    include: { _count: { select: { questoes: true } } },
  });
  if (simulados.length === 0) return [];

  const tentativas = await prisma.tentativa.findMany({
    where: { alunoId, simuladoId: { in: simulados.map((s) => s.id) } },
    select: { simuladoId: true, status: true, prazoEm: true },
  });

  const lista: SimuladoResumo[] = [];
  for (const s of simulados) {
    const minhas = tentativas.filter((t) => t.simuladoId === s.id);
    const abertaValida = minhas.some((t) => t.status === 'EM_ANDAMENTO' && t.prazoEm.getTime() > agora.getTime());
    const situacao = situacaoParaAluno(regrasDe(s), agora, minhas.length, abertaValida);
    if (situacao === null) continue;
    lista.push({
      id: s.id,
      titulo: s.titulo,
      descricao: s.descricao,
      duracaoMin: s.duracaoMin,
      totalQuestoes: s._count.questoes,
      situacao,
      abreEm: s.abreEm?.toISOString() ?? null,
      fechaEm: s.fechaEm?.toISOString() ?? null,
      maxTentativas: s.maxTentativas,
      tentativasUsadas: minhas.length,
    });
  }
  return lista;
}

function erroDoInicio(d: Extract<ResultadoInicio, { ok: false }>): ErroHttp {
  // rascunho e arquivado não revelam que existem
  if (d.codigo === 'NAO_PUBLICADO') return new ErroHttp(404, 'Simulado não encontrado.');
  return new ErroHttp(409, d.motivo, d.codigo);
}

export async function iniciarTentativa(
  alunoId: string,
  simuladoId: string,
  agora: Date = new Date(),
): Promise<{ retomada: boolean; resposta: IniciarTentativaResposta }> {
  const resultado = await prisma.$transaction(async (tx): Promise<ResultadoInicioTx> => {
    // Serializa os inícios do mesmo aluno no mesmo simulado: dois cliques não criam duas tentativas
    // nem passam do limite. O bloqueio some sozinho no fim da transação.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${alunoId}:${simuladoId}`}, 0))`;

    const simulado = await tx.simulado.findUnique({
      where: { id: simuladoId },
      include: {
        questoes: {
          orderBy: { ordem: 'asc' },
          include: {
            questao: {
              include: {
                topico: { include: { disciplina: true } },
                alternativas: { orderBy: { letra: 'asc' } },
              },
            },
          },
        },
      },
    });
    if (!simulado) return { ok: false, erro: new ErroHttp(404, 'Simulado não encontrado.') };

    // Tentativas abandonadas, fora da tolerância, deixam de ficar "em andamento" para sempre.
    // Retornar o erro (em vez de dar throw aqui) garante que a marcação de EXPIRADA seja persistida.
    await tx.tentativa.updateMany({
      where: { alunoId, simuladoId, status: 'EM_ANDAMENTO', prazoEm: { lt: limiteDeExpiracao(agora.getTime()) } },
      data: { status: 'EXPIRADA', finalizadaEm: agora },
    });

    const aberta = await tx.tentativa.findFirst({
      where: { alunoId, simuladoId, status: 'EM_ANDAMENTO', prazoEm: { gt: agora } },
    });
    const usadas = await tx.tentativa.count({ where: { alunoId, simuladoId } });

    const decisao = podeIniciarTentativa(regrasDe(simulado), agora, usadas, aberta !== null);
    if (!decisao.ok) return { ok: false, erro: erroDoInicio(decisao) };

    const tentativa =
      aberta ??
      (await tx.tentativa.create({
        data: { alunoId, simuladoId, prazoEm: calcularPrazo(agora, simulado.duracaoMin, simulado.fechaEm) },
      }));

    return {
      ok: true,
      retomada: aberta !== null,
      resposta: {
        tentativaId: tentativa.id,
        titulo: simulado.titulo,
        segundosRestantes: segundosRestantes(tentativa.prazoEm, agora.getTime()),
        questoes: simulado.questoes.map((sq) => ({
          id: sq.questao.id,
          enunciado: sq.questao.enunciado,
          disciplina: sq.questao.topico.disciplina.nome,
          topico: sq.questao.topico.nome,
          alternativas: sq.questao.alternativas.map((a) => ({
            letra: a.letra as 'A' | 'B' | 'C' | 'D' | 'E',
            texto: a.texto,
          })),
        })),
      },
    };
  });

  if (!resultado.ok) throw resultado.erro;
  return { retomada: resultado.retomada, resposta: resultado.resposta };
}

async function liberadasPorSimulado(alunoId: string, simuladoIds: string[], agora: Date): Promise<MapaRevisao> {
  const unicos = [...new Set(simuladoIds)];
  if (unicos.length === 0) return new Map();

  const [simulados, abertas] = await Promise.all([
    prisma.simulado.findMany({ where: { id: { in: unicos } } }),
    prisma.tentativa.findMany({
      where: { alunoId, simuladoId: { in: unicos }, status: 'EM_ANDAMENTO', prazoEm: { gt: agora } },
      select: { simuladoId: true },
    }),
  ]);
  const comAberta = new Set(abertas.map((a) => a.simuladoId));
  return new Map(simulados.map((s) => [s.id, revisaoLiberada(regrasDe(s), agora, comAberta.has(s.id))]));
}

export async function revisaoDisponivel(
  alunoId: string,
  simuladoId: string,
  agora: Date = new Date(),
): Promise<boolean> {
  return (await liberadasPorSimulado(alunoId, [simuladoId], agora)).get(simuladoId) ?? false;
}

/** tentativaId → a revisão dela está liberada? */
export async function revisoesDisponiveis(
  alunoId: string,
  tentativas: { id: string; simuladoId: string }[],
  agora: Date = new Date(),
): Promise<MapaRevisao> {
  const porSimulado = await liberadasPorSimulado(
    alunoId,
    tentativas.map((t) => t.simuladoId),
    agora,
  );
  return new Map(tentativas.map((t) => [t.id, porSimulado.get(t.simuladoId) ?? false]));
}