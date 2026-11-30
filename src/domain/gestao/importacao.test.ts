import { chaveEnunciado, indexarTaxonomia, validarLote } from './importacao';

const indice = indexarTaxonomia([
  {
    id: 'd1',
    nome: 'Redes',
    topicos: [
      { id: 't1', nome: 'Transporte' },
      { id: 't2', nome: 'Camada de Enlace' },
    ],
  },
  { id: 'd2', nome: 'Banco de Dados', topicos: [{ id: 't3', nome: 'SQL' }] },
]);

const linha = (extra: Record<string, unknown> = {}) => ({
  disciplina: 'Redes',
  topico: 'Transporte',
  dificuldade: 'MEDIA',
  enunciado: 'Qual protocolo oferece entrega confiável?',
  alternativas: ['TCP', 'UDP', 'IP'],
  correta: 'A',
  ...extra,
});

const validar = (linhas: unknown[], jaExistem = new Set<string>()) => validarLote(linhas, indice, jaExistem);

describe('validarLote: linhas válidas', () => {
  it('resolve o tópico, preserva os campos e numera as linhas a partir de 1', () => {
    const r = validar([linha(), linha({ enunciado: 'Outra pergunta sobre transporte?', correta: 'B' })]);
    expect(r.erros).toEqual([]);
    expect(r.validas.map((v) => v.linha)).toEqual([1, 2]);
    expect(r.validas[0]).toMatchObject({
      topicoId: 't1',
      dificuldade: 'MEDIA',
      correta: 'A',
      alternativas: ['TCP', 'UDP', 'IP'],
    });
  });

  it('ignora caixa e espaços na disciplina e no tópico', () => {
    expect(validar([linha({ disciplina: '  REDES ', topico: 'transporte' })]).validas[0].topicoId).toBe('t1');
  });

  it('uma linha inválida não impede as válidas', () => {
    const r = validar([linha(), linha({ correta: 'D' }), linha({ enunciado: 'Terceira pergunta, bem diferente?' })]);
    expect(r.validas.map((v) => v.linha)).toEqual([1, 3]);
    expect(r.erros.map((e) => e.linha)).toEqual([2]);
  });
});

describe('validarLote: taxonomia', () => {
  it('disciplina inexistente', () => {
    expect(validar([linha({ disciplina: 'Física' })]).erros).toEqual([
      { linha: 1, problemas: ['Disciplina "Física" não existe. Cadastre-a antes de importar.'] },
    ]);
  });

  it('tópico inexistente, ou de outra disciplina', () => {
    expect(validar([linha({ topico: 'SQL' })]).erros[0].problemas).toEqual([
      'Tópico "SQL" não existe na disciplina "Redes".',
    ]);
    expect(validar([linha({ topico: 'Camadas' })]).erros[0].problemas).toEqual([
      'Tópico "Camadas" não existe na disciplina "Redes".',
    ]);
  });
});

describe('validarLote: conteúdo', () => {
  it.each([
    ['correta fora do intervalo', linha({ correta: 'D' }), 'A alternativa correta não existe.'],
    ['alternativas repetidas', linha({ alternativas: ['TCP', ' tcp ', 'IP'] }), 'Há alternativas com o mesmo texto.'],
    ['alternativa vazia', linha({ alternativas: ['TCP', ' ', 'IP'] }), 'Alternativa B: Alternativa vazia.'],
    ['campo ausente', { ...linha(), disciplina: undefined }, 'disciplina: campo obrigatório.'],
  ])('%s', (_nome, bruta, problema) => {
    expect(validar([bruta]).erros[0].problemas).toContain(problema);
  });

  it('enunciado curto e dificuldade inválida, em português', () => {
    const p = validar([linha({ enunciado: 'curto', dificuldade: 'IMPOSSIVEL' })]).erros[0].problemas.join(' | ');
    expect(p).toMatch(/Enunciado muito curto/);
    expect(p).toMatch(/dificuldade: valor inválido \(aceitos: FACIL, MEDIA, DIFICIL\)/);
  });

  it('junta todos os problemas da mesma linha', () => {
    expect(
      validar([linha({ enunciado: 'x', correta: 'Z', alternativas: ['a'] })]).erros[0].problemas.length,
    ).toBeGreaterThanOrEqual(3);
  });

  it('linhas que não são objetos', () => {
    const r = validar([null, 'texto', 42]);
    expect(r.erros).toHaveLength(3);
    expect(r.erros.every((e) => e.problemas[0] === 'A linha não tem o formato esperado.')).toBe(true);
  });
});

describe('validarLote: repetidas', () => {
  it('a mesma questão dentro do lote, mesmo com caixa e espaços diferentes', () => {
    const r = validar([linha(), linha({ enunciado: '  QUAL protocolo   oferece entrega confiável?  ' })]);
    expect(r.validas).toHaveLength(1);
    expect(r.erros).toEqual([{ linha: 2, problemas: ['Repetida: é a mesma questão da linha 1.'] }]);
  });

  it('o mesmo enunciado em tópicos diferentes não é repetição', () => {
    expect(validar([linha(), linha({ topico: 'Camada de Enlace' })]).erros).toEqual([]);
  });

  it('questão que já existe no banco', () => {
    const existentes = new Set([`t1|${chaveEnunciado(linha().enunciado)}`]);
    expect(validar([linha()], existentes).erros).toEqual([
      { linha: 1, problemas: ['Já existe uma questão com este enunciado neste tópico.'] },
    ]);
  });
});

describe('chaveEnunciado', () => {
  it('ignora caixa e espaços', () => expect(chaveEnunciado('  Qual   É? ')).toBe(chaveEnunciado('qual é?')));
});