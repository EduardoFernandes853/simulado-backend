import {
  ErroApiSchema,
  FiltroSimuladosSchema,
  HistoricoItemSchema,
  ListaSimuladosSchema,
  ResultadoTentativaSchema,
  SimuladoAtualizarSchema,
  SimuladoDetalheGestaoSchema,
  SimuladoInputSchema,
  SimuladoResumoGestaoSchema,
} from './contracts';
import { chavesProibidas } from './testes/vazamento';

const Q1 = '11111111-1111-4111-8111-111111111111';
const Q2 = '22222222-2222-4222-8222-222222222222';
const simulado = (extra: Record<string, unknown> = {}) => ({
  titulo: 'Simulado de Redes',
  duracaoMin: 60,
  revisao: 'IMEDIATA',
  questaoIds: [Q1, Q2],
  ...extra,
});

const mensagens = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.success ? [] : r.error!.issues.map((i) => i.message);

describe('SimuladoInputSchema', () => {
  it('aceita o mínimo, sem datas, limite nem descrição, e rascunho vazio', () => {
    expect(SimuladoInputSchema.safeParse(simulado()).success).toBe(true);
    expect(SimuladoInputSchema.safeParse(simulado({ questaoIds: [] })).success).toBe(true);
  });

  it('aceita datas com Z e com deslocamento, e apara os textos', () => {
    const r = SimuladoInputSchema.parse(
      simulado({
        titulo: '  Simulado de Redes ',
        descricao: ' texto ',
        abreEm: '2026-12-02T10:00:00.000Z',
        fechaEm: '2026-12-02T09:30:00-03:00',
        maxTentativas: 3,
      }),
    );
    expect(r).toMatchObject({ titulo: 'Simulado de Redes', descricao: 'texto' });
  });

  it.each([
    ['título curto', { titulo: 'ab' }, 'Informe um título.'],
    ['duração curta', { duracaoMin: 4 }, 'A duração deve ficar entre 5 e 300 minutos.'],
    ['duração longa', { duracaoMin: 301 }, 'A duração deve ficar entre 5 e 300 minutos.'],
    ['duração não inteira', { duracaoMin: 60.5 }, 'A duração deve ser um número inteiro de minutos.'],
    ['limite zero', { maxTentativas: 0 }, 'O limite de tentativas deve ficar entre 1 e 20.'],
    ['limite 21', { maxTentativas: 21 }, 'O limite de tentativas deve ficar entre 1 e 20.'],
    [
      'janela invertida',
      { abreEm: '2026-12-02T12:00:00.000Z', fechaEm: '2026-12-02T10:00:00.000Z' },
      'O fechamento deve ser depois da abertura.',
    ],
    [
      'janela de duração zero',
      { abreEm: '2026-12-02T12:00:00.000Z', fechaEm: '2026-12-02T12:00:00.000Z' },
      'O fechamento deve ser depois da abertura.',
    ],
    ['questões repetidas', { questaoIds: [Q1, Q1] }, 'Há questões repetidas.'],
    [
      'mais de 100 questões',
      { questaoIds: Array.from({ length: 101 }, (_, i) => `${i}`.padStart(8, '0') + '-1111-4111-8111-111111111111') },
      'Máximo de 100 questões.',
    ],
  ])('recusa: %s', (_nome, extra, mensagem) =>
    expect(mensagens(SimuladoInputSchema.safeParse(simulado(extra)))).toContain(mensagem),
  );

  it.each([
    { abreEm: '02/12/2026' },
    { fechaEm: 'amanhã' },
    { revisao: 'DEPOIS' },
    { questaoIds: ['abc'] },
    { descricao: 'x'.repeat(501) },
  ])('recusa %p', (extra) => expect(SimuladoInputSchema.safeParse(simulado(extra)).success).toBe(false));
});

describe('SimuladoAtualizarSchema', () => {
  it('exige o atualizadoEm lido na tela', () => {
    expect(SimuladoAtualizarSchema.safeParse(simulado()).success).toBe(false);
    expect(SimuladoAtualizarSchema.safeParse(simulado({ atualizadoEm: 'ontem' })).success).toBe(false);
    expect(SimuladoAtualizarSchema.safeParse(simulado({ atualizadoEm: '2026-12-01T12:00:00.000Z' })).success).toBe(true);
  });
});

describe('FiltroSimuladosSchema', () => {
  it('padrões e limites', () => {
    expect(FiltroSimuladosSchema.parse({})).toEqual({ pagina: 1, limite: 20 });
    for (const q of [{ limite: '51' }, { pagina: '0' }, { status: 'X' }, { q: 'x'.repeat(101) }]) {
      expect(FiltroSimuladosSchema.safeParse(q).success).toBe(false);
    }
    expect(FiltroSimuladosSchema.parse({ q: '   ' }).q).toBeUndefined();
  });
});

describe('contratos de resposta', () => {
  it('gestão de simulados nunca carrega campo de gabarito', () => {
    const chaves = [
      ...Object.keys(SimuladoResumoGestaoSchema.shape),
      ...Object.keys(SimuladoDetalheGestaoSchema.shape),
    ];
    expect(chavesProibidas(Object.fromEntries(chaves.map((k) => [k, 1])))).toEqual([]);
  });

  it('a lista do aluno traz a situação e os limites; o resultado e o histórico, se a revisão está disponível', () => {
    expect(Object.keys(ListaSimuladosSchema.element.shape)).toEqual(
      expect.arrayContaining(['situacao', 'abreEm', 'fechaEm', 'maxTentativas', 'tentativasUsadas']),
    );
    expect(Object.keys(ResultadoTentativaSchema.shape)).toContain('revisaoDisponivel');
    expect(Object.keys(HistoricoItemSchema.shape)).toContain('revisaoDisponivel');
  });

  it('o erro da API aceita problemas e campos travados', () => {
    expect(ErroApiSchema.safeParse({ erro: 'x', codigo: 'PUBLICACAO_INVALIDA', problemas: ['a'] }).success).toBe(true);
    expect(
      ErroApiSchema.safeParse({ erro: 'x', codigo: 'CAMPO_TRAVADO', camposTravados: ['duracaoMin'] }).success,
    ).toBe(true);
  });
});