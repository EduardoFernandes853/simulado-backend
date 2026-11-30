import request from 'supertest';
import { criarApp } from '../../app';
import { ErroHttp } from '../../middleware/erros';
import * as questoes from '../../services/gestao/questoes';
import * as taxonomia from '../../services/gestao/taxonomia';

jest.mock('../../middleware/auth', () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.aluno = { id: '99999999-9999-4999-8999-999999999999', papel: 'PROFESSOR' };
    next();
  },
  exigirProfessor: (_req: any, _res: any, next: any) => next(),
}));

jest.mock('../../services/gestao/questoes', () => ({
  listarQuestoes: jest.fn(),
  obterQuestao: jest.fn(),
  criarQuestao: jest.fn(),
  atualizarQuestao: jest.fn(),
  duplicarQuestao: jest.fn(),
  arquivarQuestao: jest.fn(),
  desarquivarQuestao: jest.fn(),
  excluirQuestao: jest.fn(),
  importarLote: jest.fn(),
}));

jest.mock('../../services/gestao/taxonomia', () => ({
  listarTaxonomia: jest.fn(),
  criarDisciplina: jest.fn(),
  renomearDisciplina: jest.fn(),
  excluirDisciplina: jest.fn(),
  criarTopico: jest.fn(),
  renomearTopico: jest.fn(),
  excluirTopico: jest.fn(),
}));

const q = questoes as jest.Mocked<typeof questoes>;
const t = taxonomia as jest.Mocked<typeof taxonomia>;
const PROF = '99999999-9999-4999-8999-999999999999';
const ID = '44444444-4444-4444-8444-444444444444';
const valida = {
  topicoId: ID,
  dificuldade: 'MEDIA',
  enunciado: 'Qual protocolo oferece entrega confiável?',
  alternativas: ['TCP', 'UDP'],
  correta: 'A',
};
const relatorio = { simulacao: true, total: 1, validas: 1, erros: [] };

beforeEach(() => jest.resetAllMocks());

describe('questões', () => {
  it('a lista aplica os padrões do filtro e repassa ao serviço', async () => {
    q.listarQuestoes.mockResolvedValue({ itens: [], total: 0, pagina: 1, limite: 20 });
    const res = await request(criarApp()).get('/gestao/questoes');
    expect(res.status).toBe(200);
    expect(q.listarQuestoes).toHaveBeenCalledWith({ pagina: 1, limite: 20 });
  });

  it.each(['limite=1000', 'pagina=0', 'status=QUALQUER', 'topicoId=abc', 'dificuldade=X'])(
    '400 para o filtro %s',
    async (consulta) => {
      expect((await request(criarApp()).get(`/gestao/questoes?${consulta}`)).status).toBe(400);
      expect(q.listarQuestoes).not.toHaveBeenCalled();
    },
  );

  it('criar valida o corpo, repassa o autor e devolve 201', async () => {
    q.criarQuestao.mockResolvedValue({ id: ID } as never);
    const res = await request(criarApp()).post('/gestao/questoes').send(valida);
    expect(res.status).toBe(201);
    expect(q.criarQuestao).toHaveBeenCalledWith(expect.objectContaining({ topicoId: ID }), PROF);
  });

  it.each([{}, { ...valida, correta: 'D' }, { ...valida, alternativas: ['só uma'] }])(
    'criar: 400 com os campos para %p',
    async (corpo) => {
      const res = await request(criarApp()).post('/gestao/questoes').send(corpo);
      expect(res.status).toBe(400);
      expect(res.body.campos).toBeDefined();
      expect(q.criarQuestao).not.toHaveBeenCalled();
    },
  );

  it('editar exige a versão e repassa a confirmação editorial', async () => {
    q.atualizarQuestao.mockResolvedValue({ id: ID } as never);
    expect((await request(criarApp()).put(`/gestao/questoes/${ID}`).send(valida)).status).toBe(400);
    const res = await request(criarApp())
      .put(`/gestao/questoes/${ID}`)
      .send({ ...valida, versao: 2, confirmacaoEditorial: true });
    expect(res.status).toBe(200);
    expect(q.atualizarQuestao).toHaveBeenCalledWith(
      ID,
      expect.objectContaining({ versao: 2, confirmacaoEditorial: true }),
      PROF,
    );
  });

  it('o conflito do serviço chega ao cliente com o código', async () => {
    q.atualizarQuestao.mockRejectedValue(new ErroHttp(409, 'Já usada.', 'DUPLICAR'));
    const res = await request(criarApp()).put(`/gestao/questoes/${ID}`).send({ ...valida, versao: 1 });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ erro: 'Já usada.', codigo: 'DUPLICAR' });
  });

  it('excluir devolve 204; duplicar, 201; arquivar e desarquivar, 200', async () => {
    q.excluirQuestao.mockResolvedValue(undefined);
    q.duplicarQuestao.mockResolvedValue({ id: ID } as never);
    q.arquivarQuestao.mockResolvedValue({ id: ID } as never);
    q.desarquivarQuestao.mockResolvedValue({ id: ID } as never);

    const app = criarApp();
    expect((await request(app).delete(`/gestao/questoes/${ID}`)).status).toBe(204);
    expect((await request(app).post(`/gestao/questoes/${ID}/duplicar`)).status).toBe(201);
    expect((await request(app).post(`/gestao/questoes/${ID}/arquivar`)).status).toBe(200);
    expect((await request(app).post(`/gestao/questoes/${ID}/desarquivar`)).status).toBe(200);
  });

  it.each([
    ['get', '/gestao/questoes/abc'],
    ['put', '/gestao/questoes/abc'],
    ['delete', '/gestao/questoes/abc'],
    ['post', '/gestao/questoes/abc/duplicar'],
    ['post', '/gestao/questoes/abc/arquivar'],
    ['post', '/gestao/questoes/abc/desarquivar'],
  ] as const)('%s %s: 400 para id inválido', async (metodo, url) => {
    expect((await request(criarApp())[metodo](url).send({})).status).toBe(400);
  });
});

describe('importação em lote', () => {
  it('?simular=true repassa a simulação e devolve 200, mesmo com erros no relatório', async () => {
    q.importarLote.mockResolvedValue({
      relatorio: { ...relatorio, erros: [{ linha: 1, problemas: ['x'] }] },
      gravou: false,
    });
    const res = await request(criarApp()).post('/gestao/questoes/lote?simular=true').send({ linhas: [{}] });
    expect(res.status).toBe(200);
    expect(q.importarLote).toHaveBeenCalledWith([{}], true, PROF);
  });

  it('sem simular: 201 quando grava e 422 quando há erros', async () => {
    q.importarLote.mockResolvedValueOnce({ relatorio: { ...relatorio, simulacao: false, criadas: 1 }, gravou: true });
    q.importarLote.mockResolvedValueOnce({
      relatorio: { ...relatorio, simulacao: false, erros: [{ linha: 1, problemas: ['x'] }] },
      gravou: false,
    });

    const app = criarApp();
    expect((await request(app).post('/gestao/questoes/lote').send({ linhas: [{}] })).status).toBe(201);
    expect((await request(app).post('/gestao/questoes/lote').send({ linhas: [{}] })).status).toBe(422);
    expect(q.importarLote).toHaveBeenLastCalledWith([{}], false, PROF);
  });

  it.each([[{}], [{ linhas: [] }], [{ linhas: Array(101).fill({}) }], [{ linhas: 'texto' }]])(
    '400 para o corpo %#',
    async (corpo) => {
      expect((await request(criarApp()).post('/gestao/questoes/lote').send(corpo)).status).toBe(400);
      expect(q.importarLote).not.toHaveBeenCalled();
    },
  );

  it('o parser maior vale só para o lote: ~150 kB passa ali e dá 413 nas demais rotas', async () => {
    q.importarLote.mockResolvedValue({ relatorio, gravou: false });
    const linhas = Array.from({ length: 60 }, (_, i) => ({
      ...valida,
      disciplina: 'Redes',
      topico: 'Transporte',
      enunciado: `${i} ${'x'.repeat(2400)}`,
    }));
    const app = criarApp();
    expect((await request(app).post('/gestao/questoes/lote?simular=true').send({ linhas })).status).toBe(200);
    const outra = await request(app).post('/gestao/questoes').send({ linhas });
    expect(outra.status).toBe(413);
    expect(outra.body.erro).toBe('Corpo da requisição grande demais.');
  });
});

describe('taxonomia', () => {
  it('criar disciplina e tópico: valida, repassa o autor e devolve 201', async () => {
    t.criarDisciplina.mockResolvedValue({ id: ID, nome: 'Redes' });
    t.criarTopico.mockResolvedValue({ id: ID, nome: 'Camadas' });
    const app = criarApp();
    expect((await request(app).post('/gestao/disciplinas').send({ nome: '  Redes ' })).status).toBe(201);
    expect(t.criarDisciplina).toHaveBeenCalledWith('Redes', PROF);
    expect((await request(app).post('/gestao/topicos').send({ disciplinaId: ID, nome: 'Camadas' })).status).toBe(201);
    expect(t.criarTopico).toHaveBeenCalledWith(ID, 'Camadas', PROF);
  });

  it.each([
    ['post', '/gestao/disciplinas', { nome: 'x' }],
    ['post', '/gestao/disciplinas', {}],
    ['post', '/gestao/topicos', { nome: 'Camadas' }],
    ['patch', `/gestao/disciplinas/${ID}`, { nome: ' ' }],
    ['patch', `/gestao/topicos/${ID}`, { nome: 'x'.repeat(81) }],
  ] as const)('400 para %s %s com %j', async (metodo, url, corpo) => {
    expect((await request(criarApp())[metodo](url).send(corpo)).status).toBe(400);
  });

  it('renomear e excluir', async () => {
    t.renomearDisciplina.mockResolvedValue({ id: ID, nome: 'Novo' });
    t.renomearTopico.mockResolvedValue({ id: ID, nome: 'Novo' });
    const app = criarApp();
    expect((await request(app).patch(`/gestao/disciplinas/${ID}`).send({ nome: 'Novo' })).status).toBe(200);
    expect((await request(app).patch(`/gestao/topicos/${ID}`).send({ nome: 'Novo' })).status).toBe(200);
    expect((await request(app).delete(`/gestao/disciplinas/${ID}`)).status).toBe(204);
    expect((await request(app).delete(`/gestao/topicos/${ID}`)).status).toBe(204);
  });

  it('a lista devolve o que o serviço entrega', async () => {
    t.listarTaxonomia.mockResolvedValue([]);
    expect((await request(criarApp()).get('/gestao/disciplinas')).body).toEqual([]);
  });
});