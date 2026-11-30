import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { criarApp } from '../app';
import { prisma } from '../prisma';
import {
  ErroApiSchema,
  ListaTaxonomiaSchema,
  PaginaQuestoesSchema,
  QuestaoDetalheGestaoSchema,
  RelatorioLoteSchema,
} from '../contracts';
import { exigirContrato } from '../testes/contrato';
import { chavesProibidas } from '../testes/vazamento';
import {
  como,
  criarAluno,
  criarProfessor,
  criarQuestao,
  criarSimuladoCompleto,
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

const corpoQuestao = (topicoId: string, extra: Record<string, unknown> = {}) => ({
  topicoId,
  dificuldade: 'MEDIA',
  enunciado: 'Qual protocolo oferece entrega confiável?',
  alternativas: ['TCP', 'UDP'],
  correta: 'A',
  ...extra,
});

describe('contratos da gestão, com o banco real', () => {
  it('lista de questões: contrato estrito e nenhum campo de gabarito', async () => {
    const prof = await criarProfessor();
    const topico = await criarTopico();
    await criarQuestao(topico.id);
    await criarQuestao(topico.id);

    const res = await request(criarApp()).get('/gestao/questoes').set(como(prof));
    expect(res.status).toBe(200);
    const pagina = exigirContrato(PaginaQuestoesSchema, res.body);
    expect(pagina.total).toBe(2);
    expect(chavesProibidas(res.body)).toEqual([]);
  });

  it('detalhe: contrato estrito, e AQUI o gabarito aparece', async () => {
    const prof = await criarProfessor();
    const q = await criarQuestao((await criarTopico()).id, 'C');
    const res = await request(criarApp()).get(`/gestao/questoes/${q.id}`).set(como(prof));
    expect(res.status).toBe(200);
    const detalhe = exigirContrato(QuestaoDetalheGestaoSchema, res.body);
    expect(detalhe).toMatchObject({ correta: 'C', justificativa: 'A C é a correta.' });
  });

  it('taxonomia: contrato estrito', async () => {
    const prof = await criarProfessor();
    await criarTopico();
    const res = await request(criarApp()).get('/gestao/disciplinas').set(como(prof));
    expect(exigirContrato(ListaTaxonomiaSchema, res.body)).toHaveLength(1);
  });

  it('fluxo: criar (201), editar, conflito de versão com código, excluir (204)', async () => {
    const prof = await criarProfessor();
    const topico = await criarTopico();
    const app = criarApp();

    const criada = await request(app).post('/gestao/questoes').set(como(prof)).send(corpoQuestao(topico.id));
    expect(criada.status).toBe(201);

    const editada = await request(app)
      .put(`/gestao/questoes/${criada.body.id}`)
      .set(como(prof))
      .send({ ...corpoQuestao(topico.id, { justificativa: 'Nova.' }), versao: 1 });
    expect(editada.status).toBe(200);
    expect(editada.body.versao).toBe(2);

    const conflito = await request(app)
      .put(`/gestao/questoes/${criada.body.id}`)
      .set(como(prof))
      .send({ ...corpoQuestao(topico.id), versao: 1 });
    expect(conflito.status).toBe(409);
    expect(exigirContrato(ErroApiSchema, conflito.body).codigo).toBe('VERSAO_DESATUALIZADA');

    expect((await request(app).delete(`/gestao/questoes/${criada.body.id}`).set(como(prof))).status).toBe(204);
    expect((await request(app).get(`/gestao/questoes/${criada.body.id}`).set(como(prof))).status).toBe(404);
  });

  it('corpo inválido: 400 com os campos, nada gravado', async () => {
    const prof = await criarProfessor();
    const res = await request(criarApp())
      .post('/gestao/questoes')
      .set(como(prof))
      .send(corpoQuestao((await criarTopico()).id, { alternativas: ['só uma'], correta: 'D' }));
    expect(res.status).toBe(400);
    expect(res.body.campos).toBeDefined();
    expect(await prisma.questao.count()).toBe(0);
  });
});

describe('vazamento de gabarito para quem faz a prova', () => {
  async function cenario() {
    const aluno = await criarAluno({ authId: randomUUID() });
    const { simulado, questoes } = await criarSimuladoCompleto(3); // cada questão tem gabarito e justificativa no banco
    return { aluno, simulado, questoes, app: criarApp() };
  }

  it('lista de simulados, início da tentativa, histórico, perfil e resultado não trazem gabarito', async () => {
    const { aluno, simulado, questoes, app } = await cenario();
    const lista = await request(app).get('/simulados').set(como(aluno));
    const inicio = await request(app).post(`/simulados/${simulado.id}/tentativas`).set(como(aluno));
    const fim = await request(app)
      .post(`/tentativas/${inicio.body.tentativaId}/finalizar`)
      .set(como(aluno))
      .send({ respostas: questoes.map((q) => ({ questaoId: q.id, alternativa: 'A' })) });
    const historico = await request(app).get('/tentativas/minhas').set(como(aluno));
    const perfil = await request(app).get('/me').set(como(aluno));

    for (const [nome, res] of Object.entries({ lista, inicio, fim, historico, perfil })) {
      expect([nome, res.status < 300]).toEqual([nome, true]);
      expect([nome, chavesProibidas(res.body)]).toEqual([nome, []]);
    }
  });

  it.todo(
    'GET /me/dados respeita a política de revisão: hoje devolve "correta" por resposta, o que burlaria revisão após encerramento (PR 3)',
  );

  it('aluno recebe 403 nas rotas de gestão', async () => {
    const aluno = await criarAluno();
    const app = criarApp();
    expect((await request(app).get('/gestao/questoes').set(como(aluno))).status).toBe(403);
    expect((await request(app).get('/gestao/disciplinas').set(como(aluno))).status).toBe(403);
    expect((await request(app).post('/gestao/questoes/lote').set(como(aluno)).send({ linhas: [{}] })).status).toBe(403);
  });
});

describe('importação em lote pela API', () => {
  const grande = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      disciplina: 'Redes',
      topico: 'Transporte',
      dificuldade: 'FACIL',
      enunciado: `Pergunta ${i}: ${'x'.repeat(2400)}`,
      alternativas: ['Sim', 'Não'],
      correta: 'A',
    }));

  it('aceita um corpo de ~150 kB só nesta rota; nas demais, 413', async () => {
    const prof = await criarProfessor();
    await criarTopico();
    const app = criarApp();
    const linhas = grande(60);

    const simulado = await request(app).post('/gestao/questoes/lote?simular=true').set(como(prof)).send({ linhas });
    expect(simulado.status).toBe(200);
    expect(exigirContrato(RelatorioLoteSchema, simulado.body)).toMatchObject({
      simulacao: true,
      total: 60,
      validas: 60,
    });

    const outra = await request(app).post('/gestao/questoes').set(como(prof)).send({ linhas });
    expect(outra.status).toBe(413);
  });

  it('grava (201), reimportar dá 422 com o relatório, e mais de 100 linhas dá 400', async () => {
    const prof = await criarProfessor();
    await criarTopico();
    const app = criarApp();
    const linhas = grande(3);

    const ok = await request(app).post('/gestao/questoes/lote').set(como(prof)).send({ linhas });
    expect(ok.status).toBe(201);
    expect(ok.body.criadas).toBe(3);
    expect(await prisma.questao.count()).toBe(3);

    const repetido = await request(app).post('/gestao/questoes/lote').set(como(prof)).send({ linhas });
    expect(repetido.status).toBe(422);
    expect(exigirContrato(RelatorioLoteSchema, repetido.body).erros).toHaveLength(3);

    const demais = await request(app)
      .post('/gestao/questoes/lote?simular=true')
      .set(como(prof))
      .send({ linhas: Array(101).fill({}) });
    expect(demais.status).toBe(400);
  });
});