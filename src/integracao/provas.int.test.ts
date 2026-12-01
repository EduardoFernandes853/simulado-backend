import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { criarApp } from '../app';
import { prisma } from '../prisma';
import {
  DadosTitularSchema,
  ErroApiSchema,
  HistoricoSchema,
  ListaSimuladosSchema,
  ResultadoTentativaSchema,
} from '../contracts';
import { exigirContrato } from '../testes/contrato';
import { chavesProibidas } from '../testes/vazamento';
import { como, criarAluno, criarSimuladoCompleto, criarTentativa, desconectar, limparBanco } from './ajudas';

jest.mock('../middleware/auth', () => require('./authFalso'));
jest.mock('../services/conviteSupabase', () => ({
  depsSupabase: { removerUsuario: jest.fn(), buscarUsuario: jest.fn(), convidar: jest.fn() },
}));

beforeEach(limparBanco);
afterAll(desconectar);

const min = (n: number) => new Date(Date.now() + n * 60_000);
type App = ReturnType<typeof criarApp>;
const iniciar = (app: App, aluno: { id: string }, simuladoId: string) =>
  request(app).post(`/simulados/${simuladoId}/tentativas`).set(como(aluno));
const finalizar = (app: App, aluno: { id: string }, tentativaId: string) =>
  request(app).post(`/tentativas/${tentativaId}/finalizar`).set(como(aluno)).send({ respostas: [] });
const novoAluno = () => criarAluno({ authId: randomUUID() });

describe('lista de simulados do aluno', () => {
  it('mostra só o publicado e dentro da janela, com a situação certa', async () => {
    const aluno = await novoAluno();
    await criarSimuladoCompleto(1, { titulo: 'Aberto' });
    await criarSimuladoCompleto(1, { titulo: 'Em breve', abreEm: min(30) });
    await criarSimuladoCompleto(1, { titulo: 'Rascunho', status: 'RASCUNHO' });
    await criarSimuladoCompleto(1, { titulo: 'Encerrado', status: 'ENCERRADO' });
    await criarSimuladoCompleto(1, { titulo: 'Arquivado', status: 'ARQUIVADO' });
    await criarSimuladoCompleto(1, { titulo: 'Fechou por data', fechaEm: min(-1) });

    const res = await request(criarApp()).get('/simulados').set(como(aluno));
    const lista = exigirContrato(ListaSimuladosSchema, res.body);
    expect(Object.fromEntries(lista.map((s) => [s.titulo, s.situacao]))).toEqual({
      Aberto: 'DISPONIVEL',
      'Em breve': 'EM_BREVE',
    });
    expect(chavesProibidas(res.body)).toEqual([]);
  });

  it('conta as tentativas usadas e marca o limite atingido; tentativa aberta vira em andamento', async () => {
    const aluno = await novoAluno();
    const { simulado: usado } = await criarSimuladoCompleto(1, { titulo: 'Limite', maxTentativas: 1 });
    const { simulado: aberto } = await criarSimuladoCompleto(1, { titulo: 'Aberto', maxTentativas: 1 });
    await criarTentativa(aluno.id, usado.id);
    await criarTentativa(aluno.id, aberto.id, {
      status: 'EM_ANDAMENTO',
      finalizadaEm: null,
      nota: null,
      prazoEm: min(20),
    });

    const lista = exigirContrato(
      ListaSimuladosSchema,
      (await request(criarApp()).get('/simulados').set(como(aluno))).body,
    );
    const por = Object.fromEntries(lista.map((s) => [s.titulo, s]));
    expect(por.Limite).toMatchObject({ situacao: 'LIMITE_ATINGIDO', tentativasUsadas: 1, maxTentativas: 1 });
    expect(por.Aberto).toMatchObject({ situacao: 'EM_ANDAMENTO', tentativasUsadas: 1 });
  });

  it('as tentativas de outro aluno não entram na conta', async () => {
    const [eu, outro] = [await novoAluno(), await novoAluno()];
    const { simulado } = await criarSimuladoCompleto(1, { maxTentativas: 1 });
    await criarTentativa(outro.id, simulado.id);

    const lista = exigirContrato(
      ListaSimuladosSchema,
      (await request(criarApp()).get('/simulados').set(como(eu))).body,
    );
    expect(lista[0]).toMatchObject({ situacao: 'DISPONIVEL', tentativasUsadas: 0 });
  });
});

describe('iniciar tentativa', () => {
  it('o prazo nunca passa do fechamento do simulado', async () => {
    const aluno = await novoAluno();
    const { simulado } = await criarSimuladoCompleto(1, { duracaoMin: 60, fechaEm: min(10) });
    const res = await iniciar(criarApp(), aluno, simulado.id);
    expect(res.status).toBe(201);
    expect(res.body.segundosRestantes).toBeLessThanOrEqual(600);
    expect(res.body.segundosRestantes).toBeGreaterThan(590);
  });

  it.each([
    ['rascunho', { status: 'RASCUNHO' as const }, 404, undefined],
    ['arquivado', { status: 'ARQUIVADO' as const }, 404, undefined],
    ['encerrado', { status: 'ENCERRADO' as const }, 409, 'ENCERRADO'],
    ['fechado por data', { fechaEm: min(-1) }, 409, 'ENCERRADO'],
    ['ainda não abriu', { abreEm: min(30) }, 409, 'AINDA_NAO_ABRIU'],
  ])('recusa: %s', async (_nome, extra, status, codigo) => {
    const aluno = await novoAluno();
    const { simulado } = await criarSimuladoCompleto(1, extra);
    const res = await iniciar(criarApp(), aluno, simulado.id);
    expect(res.status).toBe(status);
    expect(exigirContrato(ErroApiSchema, res.body).codigo).toBe(codigo);
    expect(await prisma.tentativa.count()).toBe(0);
  });

  it('limite de tentativas: depois de finalizar a única, não começa outra', async () => {
    const aluno = await novoAluno();
    const { simulado } = await criarSimuladoCompleto(1, { maxTentativas: 1 });
    const app = criarApp();
    const primeira = await iniciar(app, aluno, simulado.id);
    expect((await finalizar(app, aluno, primeira.body.tentativaId)).status).toBe(200);
    const segunda = await iniciar(app, aluno, simulado.id);
    expect(segunda.status).toBe(409);
    expect(segunda.body.codigo).toBe('LIMITE_ATINGIDO');
  });

  it('tentativa que expirou continua contando, e a vencida é marcada como EXPIRADA', async () => {
    const aluno = await novoAluno();
    const { simulado } = await criarSimuladoCompleto(1, { maxTentativas: 1 });
    const velha = await criarTentativa(aluno.id, simulado.id, {
      status: 'EM_ANDAMENTO',
      finalizadaEm: null,
      nota: null,
      prazoEm: min(-2),
    });
    const res = await iniciar(criarApp(), aluno, simulado.id);
    expect(res.status).toBe(409);
    expect((await prisma.tentativa.findUniqueOrThrow({ where: { id: velha.id } })).status).toBe('EXPIRADA');
  });

  it('retomar não gasta tentativa: com limite 1, a segunda chamada devolve a mesma (200)', async () => {
    const aluno = await novoAluno();
    const { simulado } = await criarSimuladoCompleto(1, { maxTentativas: 1 });
    const app = criarApp();
    const a = await iniciar(app, aluno, simulado.id);
    const b = await iniciar(app, aluno, simulado.id);
    expect([a.status, b.status]).toEqual([201, 200]);
    expect(b.body.tentativaId).toBe(a.body.tentativaId);
    expect(await prisma.tentativa.count()).toBe(1);
  });

  it('dois cliques simultâneos criam uma só tentativa', async () => {
    const aluno = await novoAluno();
    const { simulado } = await criarSimuladoCompleto(1, { maxTentativas: 1 });
    const app = criarApp();
    const [a, b] = await Promise.all([iniciar(app, aluno, simulado.id), iniciar(app, aluno, simulado.id)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.tentativaId).toBe(b.body.tentativaId);
    expect(await prisma.tentativa.count()).toBe(1);
  });
});

describe('política de revisão', () => {
  const revisar = (app: App, aluno: { id: string }, tentativaId: string) =>
    request(app).get(`/tentativas/${tentativaId}/revisao`).set(como(aluno));

  async function comTentativa(extra: Parameters<typeof criarSimuladoCompleto>[1]) {
    const aluno = await novoAluno();
    const { simulado, questoes } = await criarSimuladoCompleto(2, extra);
    const tentativa = await criarTentativa(aluno.id, simulado.id);
    await prisma.resposta.create({
      data: { tentativaId: tentativa.id, questaoId: questoes[0].id, alternativa: 'A', correta: true },
    });
    return { aluno, simulado, tentativa, app: criarApp() };
  }

  const historicoDe = async (app: App, aluno: { id: string }) =>
    exigirContrato(HistoricoSchema, (await request(app).get('/tentativas/minhas').set(como(aluno))).body)[0];

  it('IMEDIATA: revisão e histórico liberados', async () => {
    const { aluno, tentativa, app } = await comTentativa({ revisao: 'IMEDIATA' });
    expect((await revisar(app, aluno, tentativa.id)).status).toBe(200);
    expect((await historicoDe(app, aluno)).revisaoDisponivel).toBe(true);
  });

  it('APOS_ENCERRAMENTO: bloqueada enquanto aberto, sem vazar nada, e liberada quando encerra', async () => {
    const { aluno, simulado, tentativa, app } = await comTentativa({ revisao: 'APOS_ENCERRAMENTO' });
    const antes = await revisar(app, aluno, tentativa.id);
    expect(antes.status).toBe(403);
    expect(exigirContrato(ErroApiSchema, antes.body).codigo).toBe('REVISAO_INDISPONIVEL');
    expect(chavesProibidas(antes.body)).toEqual([]);
    expect((await historicoDe(app, aluno)).revisaoDisponivel).toBe(false);

    await prisma.simulado.update({ where: { id: simulado.id }, data: { status: 'ENCERRADO', publicado: false } });
    expect((await revisar(app, aluno, tentativa.id)).status).toBe(200);
    expect((await historicoDe(app, aluno)).revisaoDisponivel).toBe(true);
  });

  it('APOS_ENCERRAMENTO: o fechamento por data também libera', async () => {
    const { aluno, tentativa, app } = await comTentativa({ revisao: 'APOS_ENCERRAMENTO', fechaEm: min(-5) });
    expect((await revisar(app, aluno, tentativa.id)).status).toBe(200);
  });

  it('NUNCA: nem depois de encerrado', async () => {
    const { aluno, tentativa, app } = await comTentativa({ revisao: 'NUNCA', status: 'ENCERRADO' });
    expect((await revisar(app, aluno, tentativa.id)).status).toBe(403);
  });

  it('APOS_ENCERRAMENTO: com outra tentativa aberta no mesmo simulado, continua bloqueada até ela terminar', async () => {
    const { aluno, simulado, tentativa, app } = await comTentativa({
      revisao: 'APOS_ENCERRAMENTO',
      status: 'ENCERRADO',
      maxTentativas: 2,
    });
    const aberta = await criarTentativa(aluno.id, simulado.id, {
      status: 'EM_ANDAMENTO',
      finalizadaEm: null,
      nota: null,
      prazoEm: min(20),
    });
    expect((await revisar(app, aluno, tentativa.id)).status).toBe(403);

    await prisma.tentativa.update({ where: { id: aberta.id }, data: { status: 'FINALIZADA' } });
    expect((await revisar(app, aluno, tentativa.id)).status).toBe(200);
  });

  it('ao finalizar, o resultado já diz se a revisão está disponível', async () => {
    const aluno = await novoAluno();
    const { simulado } = await criarSimuladoCompleto(1, { revisao: 'APOS_ENCERRAMENTO' });
    const app = criarApp();
    const inicio = await iniciar(app, aluno, simulado.id);
    const fim = await finalizar(app, aluno, inicio.body.tentativaId);
    expect(exigirContrato(ResultadoTentativaSchema, fim.body).revisaoDisponivel).toBe(false);
  });

  it('GET /me/dados só mostra o acerto de cada resposta quando a revisão está liberada', async () => {
    const { aluno, simulado, app } = await comTentativa({ revisao: 'APOS_ENCERRAMENTO' });
    const dados = async () =>
      exigirContrato(DadosTitularSchema, (await request(app).get('/me/dados').set(como(aluno))).body);
    expect((await dados()).tentativas[0].respostas[0].correta).toBeNull();
    await prisma.simulado.update({ where: { id: simulado.id }, data: { status: 'ENCERRADO', publicado: false } });
    expect((await dados()).tentativas[0].respostas[0].correta).toBe(true);
  });
});