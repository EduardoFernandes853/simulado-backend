import type { z } from 'zod';
import { LETRAS, LinhaLoteSchema } from '../../contracts';
import { chaveDeNome } from './taxonomia';

/** chave da disciplina → (chave do tópico → id do tópico) */
export type TaxonomiaIndice = Map<string, Map<string, string>>;

export interface DisciplinaIndexavel {
  id: string;
  nome: string;
  topicos: { id: string; nome: string }[];
}

export interface LinhaResolvida {
  linha: number;
  topicoId: string;
  dificuldade: 'FACIL' | 'MEDIA' | 'DIFICIL';
  enunciado: string;
  alternativas: string[];
  correta: string;
  justificativa?: string;
  fonte?: string;
}

export interface ErroLinha {
  linha: number;
  problemas: string[];
}

export interface ResultadoValidacaoLote {
  validas: LinhaResolvida[];
  erros: ErroLinha[];
}

export const chaveEnunciado = (enunciado: string): string => chaveDeNome(enunciado);

export function indexarTaxonomia(disciplinas: DisciplinaIndexavel[]): TaxonomiaIndice {
  const indice: TaxonomiaIndice = new Map();
  for (const d of disciplinas) {
    const topicos = new Map<string, string>();
    for (const t of d.topicos) topicos.set(chaveDeNome(t.nome), t.id);
    indice.set(chaveDeNome(d.nome), topicos);
  }
  return indice;
}

const NOMES_DOS_CAMPOS: Record<string, string> = {
  disciplina: 'disciplina',
  topico: 'tópico',
  dificuldade: 'dificuldade',
  enunciado: 'enunciado',
  alternativas: 'alternativas',
  correta: 'alternativa correta',
  justificativa: 'justificativa',
  fonte: 'fonte',
};

function descreverProblema(issue: z.ZodIssue): string {
  if (issue.path.length === 0) return 'A linha não tem o formato esperado.';
  const [campo, posicao] = issue.path;
  const nome = typeof campo === 'string' ? (NOMES_DOS_CAMPOS[campo] ?? campo) : 'linha';
  switch (issue.code) {
    case 'invalid_type':
      return issue.received === 'undefined' ? `${nome}: campo obrigatório.` : `${nome}: valor em formato inválido.`;
    case 'invalid_enum_value':
      return `${nome}: valor inválido (aceitos: ${issue.options.join(', ')}).`;
    case 'too_small':
    case 'too_big':
    case 'custom':
      return campo === 'alternativas' && typeof posicao === 'number'
        ? `Alternativa ${LETRAS[posicao] ?? posicao + 1}: ${issue.message}`
        : issue.message;
    default:
      return `${nome}: valor inválido.`;
  }
}

/** Valida o lote inteiro e aponta cada problema na sua linha (1 = primeira questão). Não grava nada. */
export function validarLote(
  linhas: unknown[],
  indice: TaxonomiaIndice,
  jaExistem: ReadonlySet<string>,
): ResultadoValidacaoLote {
  const validas: LinhaResolvida[] = [];
  const erros: ErroLinha[] = [];
  const vistasNoLote = new Map<string, number>();

  linhas.forEach((bruta, i) => {
    const linha = i + 1;
    const lida = LinhaLoteSchema.safeParse(bruta);
    if (!lida.success) {
      erros.push({ linha, problemas: lida.error.issues.map(descreverProblema) });
      return;
    }

    const d = lida.data;
    const topicos = indice.get(chaveDeNome(d.disciplina));
    if (!topicos) {
      erros.push({ linha, problemas: [`Disciplina "${d.disciplina}" não existe. Cadastre-a antes de importar.`] });
      return;
    }

    const topicoId = topicos.get(chaveDeNome(d.topico));
    if (!topicoId) {
      erros.push({ linha, problemas: [`Tópico "${d.topico}" não existe na disciplina "${d.disciplina}".`] });
      return;
    }

    const chave = `${topicoId}|${chaveEnunciado(d.enunciado)}`;
    const anterior = vistasNoLote.get(chave);
    if (anterior !== undefined) {
      erros.push({ linha, problemas: [`Repetida: é a mesma questão da linha ${anterior}.`] });
      return;
    }
    if (jaExistem.has(chave)) {
      erros.push({ linha, problemas: ['Já existe uma questão com este enunciado neste tópico.'] });
      return;
    }

    vistasNoLote.set(chave, linha);
    validas.push({
      linha,
      topicoId,
      dificuldade: d.dificuldade,
      enunciado: d.enunciado,
      alternativas: d.alternativas,
      correta: d.correta,
      justificativa: d.justificativa,
      fonte: d.fonte,
    });
  });

  return { validas, erros };
}