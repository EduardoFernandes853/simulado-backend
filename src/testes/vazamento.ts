// vazamento.ts: olha só as CHAVES, nunca os valores
const PROIBIDAS = ['correta', 'alternativacorreta', 'gabarito', 'justificativa'];

export function chavesProibidas(corpo: unknown, caminho = ''): string[] {
  if (Array.isArray(corpo)) return corpo.flatMap((v, i) => chavesProibidas(v, `${caminho}[${i}]`));
  if (typeof corpo !== 'object' || corpo === null) return [];
  return Object.entries(corpo).flatMap(([chave, valor]) => {
    const aqui = caminho ? `${caminho}.${chave}` : chave;
    return [...(PROIBIDAS.includes(chave.toLowerCase()) ? [aqui] : []), ...chavesProibidas(valor, aqui)];
  });
}

export function exigirSemVazamento(corpo: unknown): void {
  const achados = chavesProibidas(corpo);
  if (achados.length > 0) throw new Error(`Vazamento de gabarito em: ${achados.join(', ')}`);
}