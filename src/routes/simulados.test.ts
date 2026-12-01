import request from 'supertest';
import { criarApp } from '../app';
import { ErroHttp } from '../middleware/erros';
import * as provas from '../services/provas';

jest.mock('../middleware/auth', () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.aluno = { id: 'aluno-1', papel: 'ALUNO' };
    next();
  },
  exigirProfessor: (_req: any, _res: any, next: any) => next(),
}));

jest.mock('../services/provas', () => ({
  listarSimuladosDoAluno: jest.fn(),
  iniciarTentativa: jest.fn(),
  revisaoDisponivel: jest.fn(),
  revisoesDisponiveis: jest.fn(),
}));

const p = provas as jest.Mocked<typeof provas>;
const S = '44444444-4444-4444-8444-444444444444';
const resposta = {
  tentativaId: '11111111-1111-4111-8111-111111111111',
  titulo: 'Diagnóstico',
  segundosRestantes: 600,
  questoes: [],
};

beforeEach(() => jest.resetAllMocks());

describe('GET /simulados', () => {
  it('devolve o que o serviço entrega, para o aluno logado', async () => {
    p.listarSimuladosDoAluno.mockResolvedValue([]);
    const res = await request(criarApp()).get('/simulados');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
    expect(p.listarSimuladosDoAluno).toHaveBeenCalledWith('aluno-1');
  });
});

describe('POST /simulados/:id/tentativas', () => {
  it('tentativa nova: 201', async () => {
    p.iniciarTentativa.mockResolvedValue({ retomada: false, resposta });
    const res = await request(criarApp()).post(`/simulados/${S}/tentativas`);
    expect(res.status).toBe(201);
    expect(res.body).toEqual(resposta);
    expect(p.iniciarTentativa).toHaveBeenCalledWith('aluno-1', S);
  });

  it('tentativa retomada: 200', async () => {
    p.iniciarTentativa.mockResolvedValue({ retomada: true, resposta });
    expect((await request(criarApp()).post(`/simulados/${S}/tentativas`)).status).toBe(200);
  });

  it('400 para id inválido, sem chamar o serviço', async () => {
    expect((await request(criarApp()).post('/simulados/abc/tentativas')).status).toBe(400);
    expect(p.iniciarTentativa).not.toHaveBeenCalled();
  });

  it('o motivo da recusa chega ao aluno, com o código', async () => {
    p.iniciarTentativa.mockRejectedValue(
      new ErroHttp(409, 'Você já usou todas as tentativas deste simulado.', 'LIMITE_ATINGIDO'),
    );
    const res = await request(criarApp()).post(`/simulados/${S}/tentativas`);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      erro: 'Você já usou todas as tentativas deste simulado.',
      codigo: 'LIMITE_ATINGIDO',
    });
  });
});