import { prisma } from '../prisma';
import { FiltroQuestoesSchema } from '../contracts';
import type { QuestaoInput } from '../contracts';
import * as questoes from '../services/gestao/questoes';
import * as taxonomia from '../services/gestao/taxonomia';
import {
  criarAluno,
  criarProfessor,
  criarQuestao,
  criarSimuladoCompleto,
  criarTopico,
  desconectar,
  limparBanco,
} from './ajudas';

beforeEach(limparBanco);
afterAll(desconectar);

const corpo = (topicoId: string, extra: Partial<QuestaoInput> = {}): QuestaoInput => ({
  topicoId,
  dificuldade: 'MEDIA',
  enunciado: 'Qual protocolo oferece entrega confiável?',
  alternativas: ['TCP', 'UDP', 'IP', 'ICMP'],
  correta: 'A',
  justificativa: 'O TCP confirma a entrega.',
  ...extra,
});

const filtro = (extra: Record<string, unknown> = {}) => FiltroQuestoesSchema.parse(extra);
const preparar = async () => ({ prof: (await criarProfessor()).id, topico: await criarTopico() });
const erroDe = (p: Promise<unknown>) =>
  p.then(
    () => {
      throw new Error('deveria ter falhado');
    },
    (e: unknown) => e,
  );
const ID_INEXISTENTE = '00000000-0000-4000-8000-000000000000';

async function registrarUso(questaoId: string) {
  const aluno = await criarAluno();
  const simulado = await prisma.simulado.create({ data: { titulo: 'Uso' } });
  const t = await prisma.tentativa.create({
    data: { alunoId: aluno.id, simuladoId: simulado.id, prazoEm: new Date(), status: 'FINALIZADA', nota: 0 },
  });
  await prisma.resposta.create({ data: { tentativaId: t.id, questaoId, alternativa: 'B', correta: false } });
}

describe('taxonomia', () => {
  it('nome repetido, sem diferenciar caixa, dá conflito; espaços são normalizados', async () => {
    const { prof } = await preparar();
    expect((await taxonomia.criarDisciplina('  Banco   de  Dados ', prof)).nome).toBe('Banco de Dados');
    expect(await erroDe(taxonomia.criarDisciplina('BANCO DE DADOS', prof))).toMatchObject({ code: 'P2002' });
  });

  it('lista em ordem alfabética, com a contagem de questões por tópico', async () => {
    const { prof } = await preparar();
    const zeta = await taxonomia.criarDisciplina('Zeta', prof);
    const alfa = await taxonomia.criarDisciplina('Alfa', prof);
    const topico = await taxonomia.criarTopico(alfa.id, 'Primeiro', prof);
    await criarQuestao(topico.id);
    const lista = await taxonomia.listarTaxonomia();
    expect(lista.map((d) => d.nome)).toEqual(expect.arrayContaining(['Alfa', 'Zeta']));
    expect(lista.findIndex((d) => d.id === alfa.id)).toBeLessThan(lista.findIndex((d) => d.id === zeta.id));
    expect(lista.find((d) => d.id === alfa.id)!.topicos).toEqual([
      { id: topico.id, nome: 'Primeiro', totalQuestoes: 1 },
    ]);
  });

  it('renomear: conflito com nome existente e 404 para id inexistente', async () => {
    const { prof } = await preparar();
    await taxonomia.criarDisciplina('Física', prof);
    const mat = await taxonomia.criarDisciplina('Matemática', prof);
    expect(await erroDe(taxonomia.renomearDisciplina(mat.id, 'física', prof))).toMatchObject({ code: 'P2002' });
    expect(await erroDe(taxonomia.renomearDisciplina(ID_INEXISTENTE, 'Outra', prof))).toMatchObject({ status: 404 });
  });

  it('só exclui disciplina sem tópicos e tópico sem questões (arquivadas contam)', async () => {
    const { prof } = await preparar();
    const d = await taxonomia.criarDisciplina('Química', prof);
    const t = await taxonomia.criarTopico(d.id, 'Orgânica', prof);
    expect(await erroDe(taxonomia.excluirDisciplina(d.id, prof))).toMatchObject({ status: 409, codigo: 'EM_USO' });
    const q = await criarQuestao(t.id);
    await prisma.questao.update({ where: { id: q.id }, data: { status: 'ARQUIVADA' } });
    expect(await erroDe(taxonomia.excluirTopico(t.id, prof))).toMatchObject({ status: 409, codigo: 'EM_USO' });
    await prisma.questao.delete({ where: { id: q.id } });
    await taxonomia.excluirTopico(t.id, prof);
    await taxonomia.excluirDisciplina(d.id, prof);
    expect(await prisma.disciplina.count({ where: { id: d.id } })).toBe(0);
  });

  it('registra a auditoria de criação, renomeação e exclusão, com o autor', async () => {
    const { prof } = await preparar();
    const d = await taxonomia.criarDisciplina('Estatística', prof);
    await taxonomia.renomearDisciplina(d.id, 'Estatística Básica', prof);
    await taxonomia.excluirDisciplina(d.id, prof);
    const acoes = await prisma.auditoria.findMany({ where: { entidadeId: d.id }, orderBy: { criadoEm: 'asc' } });
    expect(acoes.map((a) => a.acao)).toEqual(['DISCIPLINA_CRIADA', 'DISCIPLINA_RENOMEADA', 'DISCIPLINA_EXCLUIDA']);
    expect(acoes.every((a) => a.atorId === prof)).toBe(true);
    expect(acoes[1].detalhe).toEqual({ antes: 'Estatística', depois: 'Estatística Básica' });
  });
});

describe('questões: criar e ler', () => {
  it('cria ativa, versão 1, com autoria, alternativas em ordem e gabarito, e audita', async () => {
    const { prof, topico } = await preparar();
    const criada = await questoes.criarQuestao(corpo(topico.id, { fonte: 'ENADE 2021' }), prof);
    expect(criada).toMatchObject({
      status: 'ATIVA',
      versao: 1,
      usada: false,
      correta: 'A',
      fonte: 'ENADE 2021',
      disciplina: 'Redes',
      topico: 'Transporte',
      emSimuladosPublicados: 0,
      origemId: null,
    });
    expect(criada.alternativas.map((a) => a.letra)).toEqual(['A', 'B', 'C', 'D']);
    const q = await prisma.questao.findUniqueOrThrow({ where: { id: criada.id } });
    expect(q).toMatchObject({ criadoPorId: prof, atualizadoPorId: prof });
    expect(
      await prisma.auditoria.count({ where: { acao: 'QUESTAO_CRIADA', entidadeId: criada.id, atorId: prof } }),
    ).toBe(1);
  });

  it('tópico inexistente: 404 e nada gravado', async () => {
    const { prof } = await preparar();
    expect(await erroDe(questoes.criarQuestao(corpo(ID_INEXISTENTE), prof))).toMatchObject({ status: 404 });
    expect(await prisma.questao.count()).toBe(0);
  });

  it('detalhe de questão inexistente: 404', async () => {
    expect(await erroDe(questoes.obterQuestao(ID_INEXISTENTE))).toMatchObject({ status: 404 });
  });
});

describe('questões: edição', () => {
  const criar = async () => {
    const { prof, topico } = await preparar();
    return { prof, topico, q: await questoes.criarQuestao(corpo(topico.id), prof) };
  };

  const auditoriasDeEdicao = (id: string) =>
    prisma.auditoria.findMany({ where: { entidadeId: id, acao: { in: ['QUESTAO_EDITADA', 'GABARITO_ALTERADO'] } } });

  it('metadados: sobe a versão, não audita', async () => {
    const { prof, topico, q } = await criar();
    const r = await questoes.atualizarQuestao(q.id, { ...corpo(topico.id, { justificativa: 'Nova.' }), versao: 1 }, prof);
    expect(r).toMatchObject({ versao: 2, justificativa: 'Nova.' });
    expect(await auditoriasDeEdicao(q.id)).toHaveLength(0);
  });

  it('sem mudança nenhuma, a versão não sobe', async () => {
    const { prof, topico, q } = await criar();
    expect((await questoes.atualizarQuestao(q.id, { ...corpo(topico.id), versao: 1 }, prof)).versao).toBe(1);
  });

  it('textual em questão não usada passa e audita com antes e depois', async () => {
    const { prof, topico, q } = await criar();
    await questoes.atualizarQuestao(
      q.id,
      { ...corpo(topico.id, { enunciado: 'Qual protocolo é orientado a conexão?' }), versao: 1 },
      prof,
    );
    const [a] = await auditoriasDeEdicao(q.id);
    expect(a.acao).toBe('QUESTAO_EDITADA');
    expect(a.detalhe).toMatchObject({
      tipo: 'textual',
      antes: { enunciado: 'Qual protocolo oferece entrega confiável?' },
      depois: { enunciado: 'Qual protocolo é orientado a conexão?' },
    });
  });

  it('trocar a letra correta em questão não usada passa e audita como GABARITO_ALTERADO', async () => {
    const { prof, topico, q } = await criar();
    await questoes.atualizarQuestao(q.id, { ...corpo(topico.id, { correta: 'B' }), versao: 1 }, prof);
    expect((await auditoriasDeEdicao(q.id)).map((a) => a.acao)).toEqual(['GABARITO_ALTERADO']);
  });

  it('versão desatualizada: 409 com código', async () => {
    const { prof, topico, q } = await criar();
    expect(await erroDe(questoes.atualizarQuestao(q.id, { ...corpo(topico.id), versao: 99 }, prof))).toMatchObject({
      status: 409,
      codigo: 'VERSAO_DESATUALIZADA',
    });
  });

  it('duas edições simultâneas com a mesma versão: só uma vence', async () => {
    const { prof, topico, q } = await criar();
    const [a, b] = await Promise.allSettled([
      questoes.atualizarQuestao(q.id, { ...corpo(topico.id, { justificativa: 'Primeira' }), versao: 1 }, prof),
      questoes.atualizarQuestao(q.id, { ...corpo(topico.id, { justificativa: 'Segunda' }), versao: 1 }, prof),
    ]);
    expect([a.status, b.status].sort()).toEqual(['fulfilled', 'rejected']);
    const perdeu = [a, b].find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(perdeu.reason).toMatchObject({ codigo: 'VERSAO_DESATUALIZADA' });
    expect((await prisma.questao.findUniqueOrThrow({ where: { id: q.id } })).versao).toBe(2);
  });

  it('questão usada (com respostas): estrutural pede duplicar, textual pede confirmação, metadados passam', async () => {
    const { prof, topico, q } = await criar();
    await registrarUso(q.id);

    expect(
      await erroDe(questoes.atualizarQuestao(q.id, { ...corpo(topico.id, { correta: 'B' }), versao: 1 }, prof)),
    ).toMatchObject({ codigo: 'DUPLICAR' });
    expect(
      await erroDe(
        questoes.atualizarQuestao(q.id, { ...corpo(topico.id, { alternativas: ['TCP', 'UDP'] }), versao: 1 }, prof),
      ),
    ).toMatchObject({ codigo: 'DUPLICAR' });

    const textual = {
      ...corpo(topico.id, { enunciado: 'Qual protocolo é confiável e orientado a conexão?' }),
      versao: 1,
    };
    expect(await erroDe(questoes.atualizarQuestao(q.id, textual, prof))).toMatchObject({
      codigo: 'CONFIRMACAO_NECESSARIA',
    });
    expect((await prisma.questao.findUniqueOrThrow({ where: { id: q.id } })).versao).toBe(1);

    const confirmada = await questoes.atualizarQuestao(q.id, { ...textual, confirmacaoEditorial: true }, prof);
    expect(confirmada.versao).toBe(2);
    expect(await auditoriasDeEdicao(q.id)).toHaveLength(1);

    const meta = await questoes.atualizarQuestao(
      q.id,
      { ...corpo(topico.id, { enunciado: textual.enunciado, fonte: 'ENADE' }), versao: 2 },
      prof,
    );
    expect(meta.fonte).toBe('ENADE');
  });

  it('só conta como usada a questão em simulado já publicado; em rascunho, não', async () => {
    const { prof, topico } = await preparar();
    const publicada = await questoes.criarQuestao(corpo(topico.id), prof);
    const rascunho = await questoes.criarQuestao(
      corpo(topico.id, { enunciado: 'Outra pergunta, bem diferente da primeira?' }),
      prof,
    );
    await prisma.simulado.create({
      data: { titulo: 'P', status: 'PUBLICADO', publicado: true, questoes: { create: [{ questaoId: publicada.id, ordem: 1 }] } },
    });
    await prisma.simulado.create({
      data: { titulo: 'R', status: 'RASCUNHO', questoes: { create: [{ questaoId: rascunho.id, ordem: 1 }] } },
    });
    expect(await questoes.obterQuestao(publicada.id)).toMatchObject({ usada: true, emSimuladosPublicados: 1 });
    expect(await questoes.obterQuestao(rascunho.id)).toMatchObject({ usada: false, emSimuladosPublicados: 0 });
  });

  it('mudar o tópico: passa se existe, 404 se não existe; questão arquivada não edita', async () => {
    const { prof, topico, q } = await criar();
    const outro = await criarTopico('Redes', 'Enlace');
    expect((await questoes.atualizarQuestao(q.id, { ...corpo(outro.id), versao: 1 }, prof)).topico).toBe('Enlace');
    expect(
      await erroDe(questoes.atualizarQuestao(q.id, { ...corpo(ID_INEXISTENTE), versao: 2 }, prof)),
    ).toMatchObject({ status: 404 });
    await questoes.arquivarQuestao(q.id, prof);
    expect(await erroDe(questoes.atualizarQuestao(q.id, { ...corpo(topico.id), versao: 2 }, prof))).toMatchObject({
      codigo: 'ARQUIVADA',
    });
  });
});

describe('questões: duplicar, arquivar e excluir', () => {
  it('duplicar cria uma cópia ativa, versão 1, ligada à original, mesmo se a original estiver arquivada', async () => {
    const { prof, topico } = await preparar();
    const q = await questoes.criarQuestao(corpo(topico.id, { fonte: 'ENADE' }), prof);
    await questoes.arquivarQuestao(q.id, prof);
    const copia = await questoes.duplicarQuestao(q.id, prof);
    expect(copia.id).not.toBe(q.id);
    expect(copia).toMatchObject({ status: 'ATIVA', versao: 1, origemId: q.id, correta: 'A', fonte: 'ENADE' });
    expect(copia.alternativas).toEqual(q.alternativas);
    expect(await prisma.auditoria.count({ where: { acao: 'QUESTAO_DUPLICADA', entidadeId: copia.id } })).toBe(1);
  });

  it('arquivar é idempotente e some da lista padrão, mas aparece com o filtro de status', async () => {
    const { prof, topico } = await preparar();
    const q = await questoes.criarQuestao(corpo(topico.id), prof);
    await questoes.arquivarQuestao(q.id, prof);
    await questoes.arquivarQuestao(q.id, prof);
    expect(await prisma.auditoria.count({ where: { acao: 'QUESTAO_ARQUIVADA', entidadeId: q.id } })).toBe(1);
    expect((await questoes.listarQuestoes(filtro())).total).toBe(0);
    expect((await questoes.listarQuestoes(filtro({ status: 'ARQUIVADA' }))).total).toBe(1);
    expect((await questoes.desarquivarQuestao(q.id, prof)).status).toBe('ATIVA');
  });

  it('não desarquiva uma questão que ficou inválida', async () => {
    const { prof, topico } = await preparar();
    const q = await questoes.criarQuestao(corpo(topico.id), prof);
    await questoes.arquivarQuestao(q.id, prof);
    await prisma.alternativa.deleteMany({ where: { questaoId: q.id } });
    expect(await erroDe(questoes.desarquivarQuestao(q.id, prof))).toMatchObject({ status: 409, codigo: 'INVALIDA' });
  });

  it('exclui a nunca usada, com cascata e auditoria; recusa a usada e a que está em simulado', async () => {
    const { prof, topico } = await preparar();
    const livre = await questoes.criarQuestao(corpo(topico.id), prof);
    await questoes.excluirQuestao(livre.id, prof);
    expect(await prisma.questao.count({ where: { id: livre.id } })).toBe(0);
    expect(await prisma.alternativa.count({ where: { questaoId: livre.id } })).toBe(0);
    expect(await prisma.gabarito.count({ where: { questaoId: livre.id } })).toBe(0);
    expect(await prisma.auditoria.count({ where: { acao: 'QUESTAO_EXCLUIDA', entidadeId: livre.id } })).toBe(1);

    const usada = await questoes.criarQuestao(
      corpo(topico.id, { enunciado: 'Uma pergunta que já foi respondida por alunos?' }),
      prof,
    );
    await registrarUso(usada.id);
    expect(await erroDe(questoes.excluirQuestao(usada.id, prof))).toMatchObject({ status: 409, codigo: 'EM_USO' });

    const {
      questoes: [emSimulado],
    } = await criarSimuladoCompleto(1);
    expect(await erroDe(questoes.excluirQuestao(emSimulado.id, prof))).toMatchObject({ status: 409, codigo: 'EM_USO' });
    expect(await prisma.questao.count({ where: { id: emSimulado.id } })).toBe(1);
  });
});

describe('questões: listagem', () => {
  async function semear() {
    const { prof } = await preparar();
    const redes = await criarTopico('Redes', 'Transporte');
    const bd = await criarTopico('Banco de Dados', 'SQL');
    const feitas = [];
    for (const [i, [t, dif, enun]] of (
      [
        [redes, 'FACIL', 'Qual protocolo oferece ENTREGA confiável?'],
        [redes, 'MEDIA', 'Qual camada trata do roteamento de pacotes?'],
        [redes, 'DIFICIL', 'Como funciona o controle de congestionamento?'],
        [bd, 'FACIL', 'Qual comando remove linhas de uma tabela?'],
        [bd, 'MEDIA', 'O que é uma chave estrangeira?'],
      ] as const
    ).entries()) {
      feitas.push(await questoes.criarQuestao(corpo(t.id, { dificuldade: dif, enunciado: enun }), prof));
      await new Promise((r) => setTimeout(r, 5 * (i + 1)));
    }
    return { prof, redes, bd, feitas };
  }

  it('filtra por disciplina, tópico, dificuldade e texto (sem diferenciar caixa)', async () => {
    const { bd, redes } = await semear();
    expect((await questoes.listarQuestoes(filtro({ topicoId: bd.id }))).total).toBe(2);
    expect((await questoes.listarQuestoes(filtro({ disciplinaId: redes.disciplinaId }))).total).toBe(3);
    expect((await questoes.listarQuestoes(filtro({ dificuldade: 'FACIL' }))).total).toBe(2);
    expect((await questoes.listarQuestoes(filtro({ q: 'entrega' }))).itens.map((i) => i.enunciadoResumo)).toEqual([
      'Qual protocolo oferece ENTREGA confiável?',
    ]);
  });

  it('pagina com total, sem repetir nem perder itens entre as páginas', async () => {
    await semear();
    const paginas = [1, 2, 3].map((pagina) => questoes.listarQuestoes(filtro({ pagina, limite: 2 })));
    const [p1, p2, p3] = await Promise.all(paginas);
    expect([p1.itens.length, p2.itens.length, p3.itens.length]).toEqual([2, 2, 1]);
    expect(p1.total).toBe(5);
    const ids = [...p1.itens, ...p2.itens, ...p3.itens].map((i) => i.id);
    expect(new Set(ids).size).toBe(5);
  });

  it('o item traz o resumo do enunciado, a marca de uso e NENHUM campo de gabarito', async () => {
    const { feitas } = await semear();
    await registrarUso(feitas[0].id);
    const { itens } = await questoes.listarQuestoes(filtro());
    expect(itens.find((i) => i.id === feitas[0].id)!.usada).toBe(true);
    expect(itens.find((i) => i.id === feitas[1].id)!.usada).toBe(false);
    expect(Object.keys(itens[0]).sort()).toEqual([
      'atualizadoEm',
      'dificuldade',
      'disciplina',
      'enunciadoResumo',
      'fonte',
      'id',
      'status',
      'topico',
      'topicoId',
      'usada',
      'versao',
    ]);
  });
});

describe('importação em lote', () => {
  const linha = (extra: Record<string, unknown> = {}) => ({
    disciplina: 'Redes',
    topico: 'Transporte',
    dificuldade: 'MEDIA',
    enunciado: 'Qual protocolo oferece entrega confiável?',
    alternativas: ['TCP', 'UDP', 'IP'],
    correta: 'A',
    justificativa: 'O TCP confirma.',
    ...extra,
  });

  const lote = () => [
    linha(),
    linha({ enunciado: 'Qual protocolo não confirma a entrega dos pacotes?', correta: 'B' }),
  ];

  it('simulação: relata e não grava nada, nem auditoria', async () => {
    const { prof } = await preparar();
    const r = await questoes.importarLote(lote(), true, prof);
    expect(r.gravou).toBe(false);
    expect(r.relatorio).toMatchObject({ simulacao: true, total: 2, validas: 2, erros: [] });
    expect(await prisma.questao.count()).toBe(0);
    expect(await prisma.auditoria.count({ where: { acao: 'QUESTOES_IMPORTADAS' } })).toBe(0);
  });

  it('gravação: cria tudo com alternativas e gabaritos, e uma auditoria do lote', async () => {
    const { prof } = await preparar();
    const r = await questoes.importarLote(lote(), false, prof);
    expect(r).toMatchObject({ gravou: true, relatorio: { criadas: 2, erros: [] } });
    expect(await prisma.questao.count()).toBe(2);
    expect(await prisma.alternativa.count()).toBe(6);
    expect(await prisma.gabarito.count({ where: { alternativaCorreta: 'B' } })).toBe(1);
    const aud = await prisma.auditoria.findFirstOrThrow({ where: { acao: 'QUESTOES_IMPORTADAS' } });
    expect((aud.detalhe as { questaoIds: string[] }).questaoIds).toHaveLength(2);
    expect(await prisma.questao.count({ where: { criadoPorId: prof } })).toBe(2);
  });

  it('tudo ou nada: uma linha inválida impede a gravação das válidas', async () => {
    const { prof } = await preparar();
    const r = await questoes.importarLote(
      [...lote(), linha({ enunciado: 'Terceira pergunta, também válida?', correta: 'Z' })],
      false,
      prof,
    );
    expect(r.gravou).toBe(false);
    expect(r.relatorio.erros.map((e) => e.linha)).toEqual([3]);
    expect(await prisma.questao.count()).toBe(0);
  });

  it('nome desconhecido vira erro e nunca cria disciplina nem tópico', async () => {
    const { prof } = await preparar();
    const antes = await prisma.disciplina.count();
    const r = await questoes.importarLote([linha({ disciplina: 'Redess' })], false, prof);
    expect(r.relatorio.erros[0].problemas[0]).toMatch(/Disciplina "Redess" não existe/);
    expect(await prisma.disciplina.count()).toBe(antes);
  });

  it('reimportar o mesmo arquivo é detectado; depois de arquivar, pode importar de novo', async () => {
    const { prof } = await preparar();
    await questoes.importarLote(lote(), false, prof);
    const repetido = await questoes.importarLote(lote(), false, prof);
    expect(repetido.gravou).toBe(false);
    expect(repetido.relatorio.erros.every((e) => e.problemas[0].startsWith('Já existe'))).toBe(true);
    await prisma.questao.updateMany({ data: { status: 'ARQUIVADA' } });
    expect((await questoes.importarLote(lote(), false, prof)).gravou).toBe(true);
  });
});