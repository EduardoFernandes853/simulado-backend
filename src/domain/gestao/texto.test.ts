import { resumirTexto } from './texto';

describe('resumirTexto', () => {
  it('mantém o que cabe', () => expect(resumirTexto('Curto.', 140)).toBe('Curto.'));

  it('colapsa quebras de linha e espaços', () =>
    expect(resumirTexto('  Linha 1\n\n  Linha   2 ')).toBe('Linha 1 Linha 2'));

  it('o tamanho exato cabe', () => expect(resumirTexto('a'.repeat(140))).toBe('a'.repeat(140)));

  it('corta no limite com reticências, sem passar do máximo', () => {
    const r = resumirTexto('palavra '.repeat(40), 50);
    expect(r.length).toBeLessThanOrEqual(50);
    expect(r.endsWith('…')).toBe(true);
    expect(r).not.toMatch(/\s…$/);
  });
});