import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { criarApp } from '../app';
import { prisma } from '../prisma';
import type { SimuladoAtualizar, SimuladoInput } from '../contracts';
import {
  ErroApiSchema,
  ListaSimuladosSchema,
  PaginaSimuladosSchema,
  SimuladoDetalheGestaoSchema,
} from '../contracts';
import * as simulados from '../services/gestao/simulados';
import { exigirContrato } from '../testes/contrato';
import { chavesProibidas } from '../testes/vazamento';
import {
  como,
  criarAluno,
  criarProfessor,
  criarQuestao,
  criarTentativa,
  criarTopico,
  desconectar,
  limparBanco,
} from './ajudas';

jest.mock('../middleware/auth', () => require('./authFalso'));
jest.mock('../services/conviteSupabase', () => ({
  depsSupabase: { removerUsuario: jest.fn(), buscarUsuario: jest.fn(), convidar: jest.fn() },
}));

beforeEach(limparBanco);
afterAll(desconectar);

const min = (n: number) => new Date(Date.now() + n * 60_000).toISOString();
const pausa = () => new Promise((r) => setTimeout(r, 5));
const erroDe = (p: Promise<unknown>) =>
  p.then(
    () => {
      throw new Error('deveria ter falhado');
    },
    (e: unknown) => e,
  );
const entrada = (questaoIds: string[], extra: Partial<SimuladoInput> = {}): SimuladoInput => ({
  titulo: 'Simulado de Redes',
  duracaoMin: 60,
  revisao: 'IMEDIATA',
  questaoIds,
  ...extra,
});
const comVersao = (e: SimuladoInput, atualizadoEm: string): SimuladoAtualizar => ({ ...e, atualizadoEm });

async function preparar(totalQuestoes = 3) {
  const prof = (await criarProfessor()).id;
  const topico = await criarTopico();
  const questoes = [];
  for (let i = 0; i < totalQuestoes; i++) questoes.push(await criarQuestao(topico.id));
  const ids = questoes.map((q) => q.id);
  const criar = (extra: Partial<SimuladoInput> = {}, quais = ids) => simulados.criarSimulado(entrada(quais, extra), prof);
  const publicado = async (extra: Partial<SimuladoInput> = {}) => {
    const s = await criar(extra);
    return simulados.publicarSimulado(s.id, prof);
  };
  return { prof, topico, questoes, ids, criar, publicado };
}

describe('criar e ler', () => {
  it('nasce rascunho, com ordem, autoria e auditoria, e sem nada travado', async () => {
    const { prof, ids, criar } = await preparar();
    const s = await criar({ descricao: 'Texto' });
    expect(s).toMatchObject({
      status: 'RASCUNHO',
      totalQuestoes: 3,
      tentativas: 0,
      descricao: 'Texto',
      camposTravados: [],
    });
    expect(s.questoes.map((q) => q.id)).toEqual(ids);
    expect(s.questoes.map((q) => q.ordem)).toEqual([1, 2, 3]);
    const linha = await prisma.simulado.findUniqueOrThrow({ where: { id: s.id } });
    expect(linha).toMatchObject({ publicado: false, criadoPorId: prof });
    expect(
      await prisma.auditoria.count({ where: { acao: 'SIMULADO_CRIADO', entidadeId: s.id, atorId: prof } }),
    ).toBe(1);
  });

  it('questão inexistente: 400 e nada gravado', async () => {
    const { prof } = await preparar(1);
    expect(await erroDe(simulados.criarSimulado(entrada([randomUUID()]), prof))).toMatchObject({
      status: 400,
      codigo: 'QUESTAO_INEXISTENTE',
    });
    expect(await prisma.simulado.count()).toBe(0);
  });

  it('detalhe de simulado inexistente: 404', async () => {
    expect(await erroDe(simulados.obterSimulado(randomUUID()))).toMatchObject({ status: 404 });
  });
});

describe('editar', () => {
  it('rascunho aceita tudo, inclusive recompor, e não gera auditoria', async () => {
    const { prof, ids, criar } = await preparar();
    const s = await criar();
    await pausa();
    const r = await simulados.atualizarSimulado(
      s.id,
      comVersao(
        entrada([ids[2], ids[1]], {
          titulo: 'Novo título',
          duracaoMin: 45,
          maxTentativas: 2,
          revisao: 'APOS_ENCERRAMENTO',
          abreEm: min(60),
          fechaEm: min(120),
        }),
        s.atualizadoEm,
      ),
      prof,
    );
    expect(r).toMatchObject({
      titulo: 'Novo título',
      duracaoMin: 45,
      maxTentativas: 2,
      revisao: 'APOS_ENCERRAMENTO',
      totalQuestoes: 2,
    });
    expect(r.questoes.map((q) => q.id)).toEqual([ids[2], ids[1]]);
    expect(r.questoes.map((q) => q.ordem)).toEqual([1, 2]);
    expect(r.atualizadoEm).not.toBe(s.atualizadoEm);
    expect(await prisma.auditoria.count({ where: { entidadeId: s.id, acao: 'SIMULADO_EDITADO' } })).toBe(0);
  });

  it('salvar sem mudar nada não grava: o atualizadoEm continua o mesmo', async () => {
    const { prof, ids, criar } = await preparar();
    const s = await criar();
    await pausa();
    const r = await simulados.atualizarSimulado(s.id, comVersao(entrada(ids), s.atualizadoEm), prof);
    expect(r.atualizadoEm).toBe(s.atualizadoEm);
  });

  it('versão antiga: 409; duas edições com a mesma versão: só uma vence', async () => {
    const { prof, ids, criar } = await preparar();
    const s = await criar();
    await pausa();
    const [a, b] = await Promise.allSettled([
      simulados.atualizarSimulado(s.id, comVersao(entrada(ids, { titulo: 'Primeira' }), s.atualizadoEm), prof),
      simulados.atualizarSimulado(s.id, comVersao(entrada(ids, { titulo: 'Segunda' }), s.atualizadoEm), prof),
    ]);
    expect([a.status, b.status].sort()).toEqual(['fulfilled', 'rejected']);
    expect(((a.status === 'rejected' ? a : b) as PromiseRejectedResult).reason).toMatchObject({
      codigo: 'VERSAO_DESATUALIZADA',
    });
    expect(
      await erroDe(simulados.atualizarSimulado(s.id, comVersao(entrada(ids), s.atualizadoEm), prof)),
    ).toMatchObject({ status: 409, codigo: 'VERSAO_DESATUALIZADA' });
  });

  it('publicado: muda título, descrição, fechamento e revisão (com auditoria); trava o resto e diz quais campos', async () => {
    const { prof, ids, publicado } = await preparar();
    const s = await publicado();
    expect(s.camposTravados).toEqual(['duracaoMin', 'abreEm', 'maxTentativas', 'questaoIds']);
    await pausa();
    const ok = await simulados.atualizarSimulado(
      s.id,
      comVersao(
        entrada(ids, {
          titulo: 'Outro título',
          descricao: 'Nova descrição',
          fechaEm: min(90),
          revisao: 'APOS_ENCERRAMENTO',
        }),
        s.atualizadoEm,
      ),
      prof,
    );
    expect(ok).toMatchObject({ titulo: 'Outro título', revisao: 'APOS_ENCERRAMENTO' });
    const aud = await prisma.auditoria.findFirstOrThrow({ where: { entidadeId: s.id, acao: 'SIMULADO_EDITADO' } });
    expect((aud.detalhe as { campos: string[] }).campos).toEqual(['titulo', 'descricao', 'fechaEm', 'revisao']);

    const travada = await erroDe(
      simulados.atualizarSimulado(
        s.id,
        comVersao(entrada(ids, { duracaoMin: 90, maxTentativas: 3 }), ok.atualizadoEm),
        prof,
      ),
    );
    expect(travada).toMatchObject({
      status: 409,
      codigo: 'CAMPO_TRAVADO',
      extra: { camposTravados: ['duracaoMin', 'maxTentativas'] },
    });

    const composicao = await erroDe(
      simulados.atualizarSimulado(
        s.id,
        comVersao(
          entrada([ids[0]], {
            titulo: 'Outro título',
            descricao: 'Nova descrição',
            fechaEm: ok.fechaEm ?? undefined,
            revisao: 'APOS_ENCERRAMENTO',
          }),
          ok.atualizadoEm,
        ),
        prof,
      ),
    );
    expect(composicao).toMatchObject({ codigo: 'CAMPO_TRAVADO', extra: { camposTravados: ['questaoIds'] } });
    expect((await simulados.obterSimulado(s.id)).totalQuestoes).toBe(3);
  });

  it('encerrado: só título, descrição e revisão; o fechamento trava', async () => {
    const { prof, ids, publicado } = await preparar();
    const s = await publicado();
    const e = await simulados.encerrarSimulado(s.id, prof);
    expect(e.camposTravados).toEqual(['duracaoMin', 'abreEm', 'fechaEm', 'maxTentativas', 'questaoIds']);
    expect(
      await erroDe(simulados.atualizarSimulado(s.id, comVersao(entrada(ids, { fechaEm: min(30) }), e.atualizadoEm), prof)),
    ).toMatchObject({ codigo: 'CAMPO_TRAVADO' });
    expect(
      (await simulados.atualizarSimulado(s.id, comVersao(entrada(ids, { titulo: 'Corrigido' }), e.atualizadoEm), prof))
        .titulo,
    ).toBe('Corrigido');
  });
});

describe('publicar, encerrar e arquivar', () => {
  it('publicar: muda o status, mantém o campo legado em dia e audita', async () => {
    const { prof, criar } = await preparar();
    const s = await criar();
    const p = await simulados.publicarSimulado(s.id, prof);
    expect(p.status).toBe('PUBLICADO');
    expect(await prisma.simulado.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ publicado: true });
    expect(await prisma.auditoria.count({ where: { acao: 'SIMULADO_PUBLICADO', entidadeId: s.id } })).toBe(1);
  });

  it('não publica o que está incompleto, e diz todos os problemas', async () => {
    const { prof, criar, ids } = await preparar();
    const vazio = await criar({}, []);
    expect(await erroDe(simulados.publicarSimulado(vazio.id, prof))).toMatchObject({
      status: 422,
      codigo: 'PUBLICACAO_INVALIDA',
      extra: { problemas: ['O simulado precisa ter ao menos uma questão.'] },
    });

    await prisma.questao.update({ where: { id: ids[0] }, data: { status: 'ARQUIVADA' } });
    const comArquivada = await criar({ fechaEm: min(-30) });
    const erro = (await erroDe(simulados.publicarSimulado(comArquivada.id, prof))) as {
      extra: { problemas: string[] };
    };
    expect(erro.extra.problemas).toEqual(
      expect.arrayContaining(['A questão 1 não está ativa (rascunho ou arquivada).', 'O fechamento já passou.']),
    );
    expect((await simulados.obterSimulado(comArquivada.id)).status).toBe('RASCUNHO');
  });

  it('publicar duas vezes: 409', async () => {
    const { prof, publicado } = await preparar();
    const s = await publicado();
    expect(await erroDe(simulados.publicarSimulado(s.id, prof))).toMatchObject({
      status: 409,
      codigo: 'TRANSICAO_INVALIDA',
    });
  });

  it('encerrar não mexe nas tentativas em andamento; rascunho não encerra', async () => {
    const { prof, criar, publicado } = await preparar();
    expect(await erroDe(simulados.encerrarSimulado((await criar()).id, prof))).toMatchObject({
      status: 409,
      codigo: 'TRANSICAO_INVALIDA',
    });
    const s = await publicado();
    const aluno = await criarAluno();
    const aberta = await criarTentativa(aluno.id, s.id, { status: 'EM_ANDAMENTO', finalizadaEm: null, nota: null });
    const e = await simulados.encerrarSimulado(s.id, prof);
    expect(e.status).toBe('ENCERRADO');
    expect(await prisma.simulado.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ publicado: false });
    expect((await prisma.tentativa.findUniqueOrThrow({ where: { id: aberta.id } })).status).toBe('EM_ANDAMENTO');
    expect(await prisma.auditoria.count({ where: { acao: 'SIMULADO_ENCERRADO', entidadeId: s.id } })).toBe(1);
  });

  it('arquivar: rascunho e encerrado podem; publicado e arquivado, não', async () => {
    const { prof, criar, publicado } = await preparar();
    const r = await criar();
    expect((await simulados.arquivarSimulado(r.id, prof)).status).toBe('ARQUIVADO');
    expect(await erroDe(simulados.arquivarSimulado(r.id, prof))).toMatchObject({ status: 409 });

    const p = await publicado();
    expect(await erroDe(simulados.arquivarSimulado(p.id, prof))).toMatchObject({
      status: 409,
      message: 'Encerre o simulado antes de arquivar.',
    });
    await simulados.encerrarSimulado(p.id, prof);
    expect((await simulados.arquivarSimulado(p.id, prof)).status).toBe('ARQUIVADO');
  });
});

describe('duplicar e excluir', () => {
  it('a cópia é um rascunho novo, com as mesmas questões na mesma ordem e sem datas', async () => {
    const { prof, ids, criar } = await preparar();
    const origem = await criar({
      abreEm: min(60),
      fechaEm: min(120),
      maxTentativas: 2,
      revisao: 'NUNCA',
      descricao: 'Texto',
    });
    await simulados.arquivarSimulado(origem.id, prof);
    const copia = await simulados.duplicarSimulado(origem.id, prof);
    expect(copia.id).not.toBe(origem.id);
    expect(copia).toMatchObject({
      status: 'RASCUNHO',
      titulo: 'Cópia de Simulado de Redes',
      abreEm: null,
      fechaEm: null,
      maxTentativas: 2,
      revisao: 'NUNCA',
      descricao: 'Texto',
    });
    expect(copia.questoes.map((q) => q.id)).toEqual(ids);
    expect((await simulados.obterSimulado(origem.id)).status).toBe('ARQUIVADO');
    expect(await prisma.auditoria.count({ where: { acao: 'SIMULADO_DUPLICADO', entidadeId: copia.id } })).toBe(1);
  });

  it('exclui o que nunca teve tentativa, com a composição, e preserva as questões', async () => {
    const { prof, publicado } = await preparar();
    const s = await publicado();
    await simulados.excluirSimulado(s.id, prof);
    expect(await prisma.simulado.count()).toBe(0);
    expect(await prisma.simuladoQuestao.count()).toBe(0);
    expect(await prisma.questao.count()).toBe(3);
    expect(await prisma.auditoria.count({ where: { acao: 'SIMULADO_EXCLUIDO', entidadeId: s.id } })).toBe(1);
  });

  it('com tentativas, recusa excluir: apagaria resultados de alunos', async () => {
    const { prof, publicado } = await preparar();
    const s = await publicado();
    const aluno = await criarAluno();
    await criarTentativa(aluno.id, s.id);
    expect(await erroDe(simulados.excluirSimulado(s.id, prof))).toMatchObject({ status: 409, codigo: 'EM_USO' });
    expect(await prisma.tentativa.count()).toBe(1);
    expect(await prisma.simulado.count()).toBe(1);
  });
});

describe('listar', () => {
  it('esconde os arquivados por padrão, filtra por status e por título, pagina e conta tentativas', async () => {
    const { prof, criar, publicado } = await preparar();
    const a = await criar({ titulo: 'Alfa de redes' });
    const b = await publicado({ titulo: 'Beta de bancos' });
    const c = await criar({ titulo: 'Gama arquivado' });
    await simulados.arquivarSimulado(c.id, prof);
    await criarTentativa((await criarAluno()).id, b.id);

    const f = (extra: object) => simulados.listarSimulados({ pagina: 1, limite: 20, ...extra });
    expect((await f({})).itens.map((i) => i.titulo).sort()).toEqual(['Alfa de redes', 'Beta de bancos']);
    expect((await f({ status: 'ARQUIVADO' })).itens.map((i) => i.id)).toEqual([c.id]);
    expect((await f({ status: 'PUBLICADO' })).itens[0]).toMatchObject({ id: b.id, tentativas: 1, totalQuestoes: 3 });
    expect((await f({ q: 'REDES' })).itens.map((i) => i.id)).toEqual([a.id]);

    const p1 = await f({ limite: 1 });
    const p2 = await f({ limite: 1, pagina: 2 });
    expect([p1.total, p1.itens.length, p2.itens.length]).toEqual([2, 1, 1]);
    expect(p1.itens[0].id).not.toBe(p2.itens[0].id);
  });
});

describe('pela API', () => {
  it('lista e detalhe cumprem o contrato estrito e não trazem gabarito', async () => {
    const { prof, criar } = await preparar();
    const s = await criar();
    const app = criarApp();
    const lista = await request(app).get('/gestao/simulados').set(como({ id: prof }));
    expect(exigirContrato(PaginaSimuladosSchema, lista.body).total).toBe(1);
    const detalhe = await request(app).get(`/gestao/simulados/${s.id}`).set(como({ id: prof }));
    exigirContrato(SimuladoDetalheGestaoSchema, detalhe.body);
    expect(chavesProibidas([lista.body, detalhe.body])).toEqual([]);
  });

  it('aluno recebe 403 em todas as rotas de gestão de simulados', async () => {
    const aluno = await criarAluno();
    const app = criarApp();
    const alvo = '44444444-4444-4444-8444-444444444444';
    for (const [metodo, url] of [
      ['get', '/gestao/simulados'],
      ['post', '/gestao/simulados'],
      ['get', `/gestao/simulados/${alvo}`],
      ['put', `/gestao/simulados/${alvo}`],
      ['delete', `/gestao/simulados/${alvo}`],
      ['post', `/gestao/simulados/${alvo}/publicar`],
      ['post', `/gestao/simulados/${alvo}/encerrar`],
      ['post', `/gestao/simulados/${alvo}/arquivar`],
      ['post', `/gestao/simulados/${alvo}/duplicar`],
    ] as const) {
      expect([metodo, url, (await request(app)[metodo](url).set(como(aluno)).send({})).status]).toEqual([
        metodo,
        url,
        403,
      ]);
    }
  });

  it('publicar um incompleto: 422 com a lista de problemas no corpo', async () => {
    const { prof, criar } = await preparar();
    const vazio = await criar({}, []);
    const res = await request(criarApp()).post(`/gestao/simulados/${vazio.id}/publicar`).set(como({ id: prof }));
    expect(res.status).toBe(422);
    expect(exigirContrato(ErroApiSchema, res.body)).toMatchObject({
      codigo: 'PUBLICACAO_INVALIDA',
      problemas: expect.any(Array),
    });
  });

  it('de ponta a ponta: o aluno só vê o simulado enquanto ele está publicado', async () => {
    const { prof, criar } = await preparar();
    const aluno = await criarAluno({ authId: randomUUID() });
    const app = criarApp();
    const s = await criar({ titulo: 'Visível só publicado' });
    const vistos = async () =>
      exigirContrato(ListaSimuladosSchema, (await request(app).get('/simulados').set(como(aluno))).body).map(
        (x) => x.titulo,
      );
    expect(await vistos()).toEqual([]);
    await request(app).post(`/gestao/simulados/${s.id}/publicar`).set(como({ id: prof })).expect(200);
    expect(await vistos()).toEqual(['Visível só publicado']);
    await request(app).post(`/gestao/simulados/${s.id}/encerrar`).set(como({ id: prof })).expect(200);
    expect(await vistos()).toEqual([]);
  });
});