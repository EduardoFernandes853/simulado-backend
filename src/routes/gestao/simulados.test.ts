import request from 'supertest';
import { criarApp } from '../../app';
import { ErroHttp } from '../../middleware/erros';
import * as simulados from '../../services/gestao/simulados';

jest.mock('../../middleware/auth', () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.aluno = { id: '99999999-9999-4999-8999-999999999999', papel: 'PROFESSOR' };
    next();
  },
  exigirProfessor: (_req: any, _res: any, next: any) => next(),
}));

jest.mock('../../services/gestao/simulados', () => ({
  listarSimulados: jest.fn(),
  obterSimulado: jest.fn(),
  criarSimulado: jest.fn(),
  atualizarSimulado: jest.fn(),
  excluirSimulado: jest.fn(),
  publicarSimulado: jest.fn(),
  encerrarSimulado: jest.fn(),
  arquivarSimulado: jest.fn(),
  duplicarSimulado: jest.fn(),
}));

const s = simulados as jest.Mocked<typeof simulados>;
const PROF = '99999999-9999-4999-8999-999999999999';
const ID = '44444444-4444-4444-8444-444444444444';
const Q = '11111111-1111-4111-8111-111111111111';
const valido = { titulo: 'Simulado de Redes', duracaoMin: 60, revisao: 'IMEDIATA', questaoIds: [Q] };

beforeEach(() => jest.resetAllMocks());

it('a lista aplica os padrões do filtro', async () => {
  s.listarSimulados.mockResolvedValue({ itens: [], total: 0, pagina: 1, limite: 20 });
  expect((await request(criarApp()).get('/gestao/simulados')).status).toBe(200);
  expect(s.listarSimulados).toHaveBeenCalledWith({ pagina: 1, limite: 20 });
});

it.each(['limite=1000', 'pagina=0', 'status=QUALQUER'])('400 para o filtro %s', async (c) => {
  expect((await request(criarApp()).get(`/gestao/simulados?${c}`)).status).toBe(400);
});

it('criar valida, repassa o autor e devolve 201', async () => {
  s.criarSimulado.mockResolvedValue({ id: ID } as never);
  const res = await request(criarApp()).post('/gestao/simulados').send(valido);
  expect(res.status).toBe(201);
  expect(s.criarSimulado).toHaveBeenCalledWith(expect.objectContaining({ titulo: 'Simulado de Redes' }), PROF);
});

it.each([
  {},
  { ...valido, duracaoMin: 2 },
  { ...valido, questaoIds: [Q, Q] },
  { ...valido, abreEm: '2026-12-02T12:00:00Z', fechaEm: '2026-12-02T10:00:00Z' },
])('criar: 400 para %j', async (corpo) => {
  const res = await request(criarApp()).post('/gestao/simulados').send(corpo);
  expect(res.status).toBe(400);
  expect(res.body.campos).toBeDefined();
  expect(s.criarSimulado).not.toHaveBeenCalled();
});

it('editar exige o atualizadoEm e repassa o autor', async () => {
  s.atualizarSimulado.mockResolvedValue({ id: ID } as never);
  expect((await request(criarApp()).put(`/gestao/simulados/${ID}`).send(valido)).status).toBe(400);
  const res = await request(criarApp())
    .put(`/gestao/simulados/${ID}`)
    .send({ ...valido, atualizadoEm: '2026-12-01T12:00:00.000Z' });
  expect(res.status).toBe(200);
  expect(s.atualizarSimulado).toHaveBeenCalledWith(
    ID,
    expect.objectContaining({ atualizadoEm: '2026-12-01T12:00:00.000Z' }),
    PROF,
  );
});

it('a recusa de campo travado chega ao cliente com a lista dos campos', async () => {
  s.atualizarSimulado.mockRejectedValue(
    new ErroHttp(409, 'Estes campos não podem mudar agora.', 'CAMPO_TRAVADO', { camposTravados: ['duracaoMin'] }),
  );
  const res = await request(criarApp())
    .put(`/gestao/simulados/${ID}`)
    .send({ ...valido, atualizadoEm: '2026-12-01T12:00:00.000Z' });
  expect(res.status).toBe(409);
  expect(res.body).toEqual({
    erro: 'Estes campos não podem mudar agora.',
    codigo: 'CAMPO_TRAVADO',
    camposTravados: ['duracaoMin'],
  });
});

it('publicar: 200, e 422 com os problemas', async () => {
  s.publicarSimulado.mockResolvedValueOnce({ id: ID } as never);
  s.publicarSimulado.mockRejectedValueOnce(
    new ErroHttp(422, 'Ainda não.', 'PUBLICACAO_INVALIDA', { problemas: ['sem questões'] }),
  );
  const app = criarApp();
  expect((await request(app).post(`/gestao/simulados/${ID}/publicar`)).status).toBe(200);
  const ruim = await request(app).post(`/gestao/simulados/${ID}/publicar`);
  expect(ruim.status).toBe(422);
  expect(ruim.body.problemas).toEqual(['sem questões']);
});

it('encerrar e arquivar: 200; duplicar: 201; excluir: 204', async () => {
  s.encerrarSimulado.mockResolvedValue({ id: ID } as never);
  s.arquivarSimulado.mockResolvedValue({ id: ID } as never);
  s.duplicarSimulado.mockResolvedValue({ id: ID } as never);
  s.excluirSimulado.mockResolvedValue(undefined);
  const app = criarApp();
  expect((await request(app).post(`/gestao/simulados/${ID}/encerrar`)).status).toBe(200);
  expect((await request(app).post(`/gestao/simulados/${ID}/arquivar`)).status).toBe(200);
  expect((await request(app).post(`/gestao/simulados/${ID}/duplicar`)).status).toBe(201);
  expect((await request(app).delete(`/gestao/simulados/${ID}`)).status).toBe(204);
});

it.each([
  ['get', '/gestao/simulados/abc'],
  ['put', '/gestao/simulados/abc'],
  ['delete', '/gestao/simulados/abc'],
  ['post', '/gestao/simulados/abc/publicar'],
  ['post', '/gestao/simulados/abc/encerrar'],
  ['post', '/gestao/simulados/abc/arquivar'],
  ['post', '/gestao/simulados/abc/duplicar'],
] as const)('%s %s: 400 para id inválido', async (metodo, url) => {
  expect((await request(criarApp())[metodo](url).send({})).status).toBe(400);
});