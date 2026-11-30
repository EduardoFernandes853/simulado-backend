import { chavesProibidas, exigirSemVazamento } from './vazamento';

describe('chavesProibidas', () => {
  it('corpo limpo', () =>
    expect(chavesProibidas({ id: 1, alternativas: [{ letra: 'A', texto: 'TCP' }] })).toEqual([]));

  it('acha no nível raiz', () => expect(chavesProibidas({ correta: 'A' })).toEqual(['correta']));

  it('acha em listas e objetos aninhados, com o caminho', () => {
    expect(chavesProibidas({ questoes: [{ ok: 1 }, { dados: { gabarito: 'B' } }] })).toEqual([
      'questoes[1].dados.gabarito',
    ]);
  });

  it('acha em lista na raiz', () =>
    expect(chavesProibidas([{ justificativa: 'x' }])).toEqual(['[0].justificativa']));

  it('ignora maiúsculas e minúsculas', () => {
    expect(chavesProibidas({ Gabarito: 1, alternativaCorreta: 2 }).sort()).toEqual([
      'Gabarito',
      'alternativaCorreta',
    ]);
  });

  it('olha só as chaves, nunca os valores', () =>
    expect(chavesProibidas({ texto: 'a resposta correta e o gabarito' })).toEqual([]));

  it('valores nulos e primitivos não quebram, e chave com valor nulo ainda conta', () => {
    expect(chavesProibidas(null)).toEqual([]);
    expect(chavesProibidas('texto')).toEqual([]);
    expect(chavesProibidas({ correta: null })).toEqual(['correta']);
  });
});

describe('exigirSemVazamento', () => {
  it('não lança quando limpo', () => expect(() => exigirSemVazamento({ a: 1 })).not.toThrow());
  it('lança dizendo onde', () => expect(() => exigirSemVazamento({ x: { correta: 'A' } })).toThrow(/x\.correta/));
});