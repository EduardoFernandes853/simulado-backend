import {
  ErroApiSchema,
  FiltroQuestoesSchema,
  LinhaLoteSchema,
  LoteBodySchema,
  NomeTaxonomiaSchema,
  PaginaQuestoesSchema,
  QuestaoAtualizarSchema,
  QuestaoDetalheGestaoSchema,
  QuestaoInputSchema,
  QuestaoResumoGestaoSchema,
  RelatorioLoteSchema,
} from './contracts';
import { validarParaAtivar } from './domain/gestao/questao';
import { chavesProibidas } from './testes/vazamento';

const T = '11111111-1111-4111-8111-111111111111';
const ENUNCIADO = 'Qual protocolo oferece entrega confiável?';

const questao = (extra: Record<string, unknown> = {}) => ({
  topicoId: T,
  dificuldade: 'MEDIA',
  enunciado: ENUNCIADO,
  alternativas: ['TCP', 'UDP', 'IP'],
  correta: 'A',
  ...extra,
});

describe('QuestaoInputSchema', () => {
  it('aceita uma questão válida e apara os textos', () => {
    const r = QuestaoInputSchema.parse(
      questao({ enunciado: `  ${ENUNCIADO}  `, alternativas: [' TCP ', 'UDP'], fonte: ' ENADE ' }),
    );
    expect(r.enunciado).toBe(ENUNCIADO);
    expect(r.alternativas).toEqual(['TCP', 'UDP']);
    expect(r.fonte).toBe('ENADE');
  });

  it.each([
    ['uma alternativa', { alternativas: ['TCP'] }, 'Informe ao menos 2 alternativas.'],
    ['seis alternativas', { alternativas: ['a', 'b', 'c', 'd', 'e', 'f'] }, 'No máximo 5 alternativas.'],
    ['alternativa vazia', { alternativas: ['TCP', ' '] }, 'Alternativa vazia.'],
    ['alternativas repetidas', { alternativas: ['TCP', ' tcp '] }, 'Há alternativas com o mesmo texto.'],
    ['correta fora do intervalo', { correta: 'C', alternativas: ['TCP', 'UDP'] }, 'A alternativa correta não existe.'],
    ['enunciado curto', { enunciado: 'curto' }, 'Enunciado muito curto (mínimo de 10 caracteres).'],
  ])('recusa: %s', (_nome, extra, mensagem) => {
    const r = QuestaoInputSchema.safeParse(questao(extra));
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.map((i) => i.message)).toContain(mensagem);
  });

  it.each([{ topicoId: 'abc' }, { dificuldade: 'X' }, { correta: 'Z' }])('recusa %p', (extra) => {
    expect(QuestaoInputSchema.safeParse(questao(extra)).success).toBe(false);
  });
});

describe('o schema e as regras de domínio concordam', () => {
  const casos: [string, string[], string][] = [
    ['completa', ['TCP', 'UDP', 'IP', 'ICMP'], 'A'],
    ['duas alternativas', ['Sim', 'Não'], 'B'],
    ['cinco alternativas', ['a', 'b', 'c', 'd', 'e'], 'E'],
    ['uma alternativa', ['TCP'], 'A'],
    ['seis alternativas', ['a', 'b', 'c', 'd', 'e', 'f'], 'A'],
    ['alternativa vazia', ['TCP', ' ', 'IP'], 'A'],
    ['alternativas repetidas', ['TCP', ' tcp ', 'IP'], 'A'],
    ['correta fora do intervalo', ['TCP', 'UDP'], 'C'],
    ['correta que não é letra', ['TCP', 'UDP'], 'Z'],
  ];

  it.each(casos)('%s', (_nome, alternativas, correta) => {
    const dominio = validarParaAtivar({ topicoId: T, dificuldade: 'MEDIA', enunciado: ENUNCIADO, alternativas, correta });
    expect(QuestaoInputSchema.safeParse(questao({ alternativas, correta })).success).toBe(dominio.length === 0);
  });
});

describe('QuestaoAtualizarSchema', () => {
  it('exige a versão e aceita a confirmação editorial', () => {
    expect(QuestaoAtualizarSchema.safeParse(questao()).success).toBe(false);
    expect(QuestaoAtualizarSchema.safeParse(questao({ versao: 0 })).success).toBe(false);
    expect(QuestaoAtualizarSchema.parse(questao({ versao: 3, confirmacaoEditorial: true })).confirmacaoEditorial).toBe(
      true,
    );
  });
});

describe('LinhaLoteSchema e LoteBodySchema', () => {
  it('a linha pede disciplina e tópico por nome e normaliza espaços', () => {
    const { topicoId: _t, ...base } = questao();
    const r = LinhaLoteSchema.parse({ ...base, disciplina: '  Banco   de Dados ', topico: ' SQL ' });
    expect(r).toMatchObject({ disciplina: 'Banco de Dados', topico: 'SQL' });
  });

  it('o corpo aceita de 1 a 100 linhas, sem julgar o conteúdo de cada uma', () => {
    expect(LoteBodySchema.safeParse({ linhas: [] }).success).toBe(false);
    expect(LoteBodySchema.safeParse({ linhas: Array(101).fill({}) }).success).toBe(false);
    expect(LoteBodySchema.safeParse({ linhas: [null, 'texto', {}] }).success).toBe(true);
  });
});

describe('FiltroQuestoesSchema', () => {
  it('aplica os padrões e converte texto em número', () => {
    expect(FiltroQuestoesSchema.parse({})).toEqual({ pagina: 1, limite: 20 });
    expect(FiltroQuestoesSchema.parse({ pagina: '3', limite: '10' })).toMatchObject({ pagina: 3, limite: 10 });
  });

  it.each([
    { limite: '51' },
    { pagina: '0' },
    { status: 'X' },
    { topicoId: 'abc' },
    { dificuldade: 'X' },
    { q: 'x'.repeat(101) },
  ])('recusa %p', (q) => expect(FiltroQuestoesSchema.safeParse(q).success).toBe(false));

  it('apara a busca, e busca vazia vira ausente', () => {
    expect(FiltroQuestoesSchema.parse({ q: '  redes ' }).q).toBe('redes');
    expect(FiltroQuestoesSchema.parse({ q: '   ' }).q).toBeUndefined();
  });
});

describe('NomeTaxonomiaSchema', () => {
  it('colapsa espaços e exige de 2 a 80 caracteres', () => {
    expect(NomeTaxonomiaSchema.parse('  Banco   de  Dados ')).toBe('Banco de Dados');
    expect(NomeTaxonomiaSchema.safeParse(' x ').success).toBe(false);
    expect(NomeTaxonomiaSchema.safeParse('x'.repeat(81)).success).toBe(false);
  });
});

describe('contratos de resposta', () => {
  it('o resumo da lista NÃO tem nenhum campo de gabarito', () => {
    const chaves = Object.fromEntries(Object.keys(QuestaoResumoGestaoSchema.shape).map((k) => [k, 1]));
    expect(chavesProibidas(chaves)).toEqual([]);
  });

  it('o detalhe tem o gabarito, e a página é feita de resumos', () => {
    expect(Object.keys(QuestaoDetalheGestaoSchema.shape)).toEqual(
      expect.arrayContaining(['correta', 'justificativa', 'alternativas']),
    );
    expect(Object.keys(PaginaQuestoesSchema.shape)).toEqual(['itens', 'total', 'pagina', 'limite']);
  });

  it('erro da API: mensagem e código opcional', () => {
    expect(ErroApiSchema.safeParse({ erro: 'x' }).success).toBe(true);
    expect(ErroApiSchema.safeParse({ erro: 'x', codigo: 'DUPLICAR' }).success).toBe(true);
    expect(ErroApiSchema.safeParse({ codigo: 'DUPLICAR' }).success).toBe(false);
  });

  it('relatório do lote', () => {
    expect(
      RelatorioLoteSchema.safeParse({
        simulacao: true,
        total: 2,
        validas: 1,
        erros: [{ linha: 2, problemas: ['x'] }],
      }).success,
    ).toBe(true);
  });
});