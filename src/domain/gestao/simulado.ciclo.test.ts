import {
  alteracoesDoSimulado,
  camposTravadosPara,
  podeTransicionar,
  revisaoLiberada,
  situacaoParaAluno,
  tituloDaCopia,
} from './simulado';
import type { SimuladoEditavel, SimuladoRegras, StatusSimulado } from './simulado';

const em = (iso: string) => new Date(iso);
const AGORA = em('2026-12-01T12:00:00.000Z');

const regras = (extra: Partial<SimuladoRegras> = {}): SimuladoRegras => ({
  status: 'PUBLICADO',
  duracaoMin: 60,
  abreEm: null,
  fechaEm: null,
  maxTentativas: null,
  revisao: 'IMEDIATA',
  ...extra,
});

describe('situacaoParaAluno', () => {
  it('publicado e aberto', () => expect(situacaoParaAluno(regras(), AGORA, 0, false)).toBe('DISPONIVEL'));

  it('abre no futuro: em breve', () =>
    expect(situacaoParaAluno(regras({ abreEm: em('2026-12-01T13:00:00.000Z') }), AGORA, 0, false)).toBe('EM_BREVE'));

  it('limite atingido', () =>
    expect(situacaoParaAluno(regras({ maxTentativas: 2 }), AGORA, 2, false)).toBe('LIMITE_ATINGIDO'));

  it('tentativa aberta: em andamento, mesmo com o limite atingido', () =>
    expect(situacaoParaAluno(regras({ maxTentativas: 1 }), AGORA, 1, true)).toBe('EM_ANDAMENTO'));

  it.each<StatusSimulado>(['RASCUNHO', 'ENCERRADO', 'ARQUIVADO'])(
    '%s não aparece para o aluno, nem com tentativa aberta',
    (status) => {
      expect(situacaoParaAluno(regras({ status }), AGORA, 0, false)).toBeNull();
      expect(situacaoParaAluno(regras({ status }), AGORA, 0, true)).toBeNull();
    },
  );

  it('fechado por data não aparece', () =>
    expect(situacaoParaAluno(regras({ fechaEm: AGORA }), AGORA, 0, false)).toBeNull());
});

describe('revisaoLiberada: tentativa aberta no mesmo simulado', () => {
  const apos = (extra: Partial<SimuladoRegras> = {}) =>
    regras({ revisao: 'APOS_ENCERRAMENTO', status: 'ENCERRADO', ...extra });

  it('APOS_ENCERRAMENTO fica bloqueada enquanto há tentativa aberta, mesmo com o simulado encerrado', () => {
    expect(revisaoLiberada(apos(), AGORA, true)).toBe(false);
    expect(revisaoLiberada(apos(), AGORA, false)).toBe(true);
    expect(revisaoLiberada(apos({ status: 'PUBLICADO', fechaEm: em('2026-12-01T11:00:00.000Z') }), AGORA, true)).toBe(
      false,
    );
  });

  it('IMEDIATA libera e NUNCA bloqueia, com ou sem tentativa aberta', () => {
    expect(revisaoLiberada(regras({ revisao: 'IMEDIATA' }), AGORA, true)).toBe(true);
    expect(revisaoLiberada(regras({ revisao: 'NUNCA', status: 'ENCERRADO' }), AGORA, false)).toBe(false);
  });
});

describe('alteracoesDoSimulado', () => {
  const base: SimuladoEditavel = {
    titulo: 'Simulado de Redes',
    descricao: 'Texto',
    duracaoMin: 60,
    abreEm: em('2026-12-02T10:00:00.000Z'),
    fechaEm: em('2026-12-02T12:00:00.000Z'),
    maxTentativas: 2,
    revisao: 'IMEDIATA',
    questaoIds: ['q1', 'q2', 'q3'],
  };
  const com = (extra: Partial<SimuladoEditavel>): SimuladoEditavel => ({ ...base, ...extra });

  it('sem mudança, com datas iguais em objetos diferentes', () => {
    expect(
      alteracoesDoSimulado(base, {
        ...base,
        abreEm: new Date(base.abreEm!.getTime()),
        questaoIds: [...base.questaoIds],
      }),
    ).toEqual([]);
  });

  it('espaços nas pontas e descrição nula ou vazia não contam', () => {
    expect(
      alteracoesDoSimulado(com({ descricao: null }), com({ titulo: '  Simulado de Redes ', descricao: '' })),
    ).toEqual([]);
  });

  it.each([
    ['titulo', com({ titulo: 'Outro' })],
    ['descricao', com({ descricao: 'Nova' })],
    ['duracaoMin', com({ duracaoMin: 90 })],
    ['abreEm', com({ abreEm: null })],
    ['fechaEm', com({ fechaEm: em('2026-12-02T13:00:00.000Z') })],
    ['maxTentativas', com({ maxTentativas: null })],
    ['revisao', com({ revisao: 'NUNCA' })],
    ['questaoIds', com({ questaoIds: ['q1', 'q2'] })],
    ['questaoIds', com({ questaoIds: ['q1', 'q2', 'q4'] })],
  ])('detecta mudança em %s', (campo, depois) => expect(alteracoesDoSimulado(base, depois)).toEqual([campo]));

  it('reordenar as questões é mudança de composição', () => {
    expect(alteracoesDoSimulado(base, com({ questaoIds: ['q3', 'q2', 'q1'] }))).toEqual(['questaoIds']);
  });

  it('várias mudanças saem sempre na mesma ordem', () => {
    expect(alteracoesDoSimulado(base, com({ revisao: 'NUNCA', titulo: 'X', duracaoMin: 5 }))).toEqual([
      'titulo',
      'duracaoMin',
      'revisao',
    ]);
  });
});

describe('camposTravadosPara', () => {
  it('rascunho não trava nada', () => expect(camposTravadosPara('RASCUNHO')).toEqual([]));
  it('publicado', () =>
    expect(camposTravadosPara('PUBLICADO')).toEqual(['duracaoMin', 'abreEm', 'maxTentativas', 'questaoIds']));
  it('encerrado', () =>
    expect(camposTravadosPara('ENCERRADO')).toEqual([
      'duracaoMin',
      'abreEm',
      'fechaEm',
      'maxTentativas',
      'questaoIds',
    ]));
  it('arquivado trava tudo', () => expect(camposTravadosPara('ARQUIVADO')).toHaveLength(8));
});

describe('podeTransicionar', () => {
  it.each<[StatusSimulado, 'publicar' | 'encerrar' | 'arquivar', string | null]>([
    ['RASCUNHO', 'publicar', 'PUBLICADO'],
    ['PUBLICADO', 'publicar', null],
    ['ENCERRADO', 'publicar', null],
    ['ARQUIVADO', 'publicar', null],
    ['PUBLICADO', 'encerrar', 'ENCERRADO'],
    ['RASCUNHO', 'encerrar', null],
    ['ENCERRADO', 'encerrar', null],
    ['ARQUIVADO', 'encerrar', null],
    ['RASCUNHO', 'arquivar', 'ARQUIVADO'],
    ['ENCERRADO', 'arquivar', 'ARQUIVADO'],
    ['PUBLICADO', 'arquivar', null],
    ['ARQUIVADO', 'arquivar', null],
  ])('%s + %s → %s', (status, acao, esperado) => {
    const r = podeTransicionar(status, acao);
    if (esperado) expect(r).toEqual({ ok: true, para: esperado });
    else expect(r.ok).toBe(false);
  });

  it('explica por que não pode arquivar um simulado publicado', () => {
    expect(podeTransicionar('PUBLICADO', 'arquivar')).toEqual({
      ok: false,
      motivo: 'Encerre o simulado antes de arquivar.',
    });
  });
});

describe('tituloDaCopia', () => {
  it('prefixa o título', () => expect(tituloDaCopia('  Simulado de Redes ')).toBe('Cópia de Simulado de Redes'));

  it('nunca passa de 120 caracteres', () => {
    const r = tituloDaCopia('x'.repeat(120));
    expect(r.length).toBeLessThanOrEqual(120);
    expect(r.endsWith('…')).toBe(true);
  });
});