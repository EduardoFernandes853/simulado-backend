import { z } from 'zod';

export const IdSchema = z.string().uuid();
export const LetraSchema = z.enum(['A', 'B', 'C', 'D', 'E']);
export const SituacaoAlunoSchema = z.enum(['DISPONIVEL', 'EM_BREVE', 'EM_ANDAMENTO', 'LIMITE_ATINGIDO']);

export const AlunoSchema = z.object({
  id: IdSchema,
  nome: z.string(),
  matricula: z.string(),
  email: z.string().email(),
  papel: z.enum(['ALUNO', 'PROFESSOR']),
  avisoVersao: z.string().nullable(),
});

export const SimuladoResumoSchema = z.object({
  id: IdSchema,
  titulo: z.string(),
  descricao: z.string().nullable(),
  duracaoMin: z.number().int(),
  totalQuestoes: z.number().int(),
  situacao: SituacaoAlunoSchema,
  abreEm: z.string().nullable(),
  fechaEm: z.string().nullable(),
  maxTentativas: z.number().int().nullable(),
  tentativasUsadas: z.number().int(),
});
export const ListaSimuladosSchema = z.array(SimuladoResumoSchema);

export const QuestaoProvaSchema = z.object({
  id: IdSchema,
  enunciado: z.string(),
  disciplina: z.string(),
  topico: z.string(),
  alternativas: z.array(z.object({ letra: LetraSchema, texto: z.string() })),
});

export const IniciarTentativaRespostaSchema = z.object({
  tentativaId: IdSchema,
  titulo: z.string(),
  segundosRestantes: z.number().int().nonnegative(),
  questoes: z.array(QuestaoProvaSchema),
});

export const FinalizarTentativaBodySchema = z.object({
  respostas: z.array(z.object({ questaoId: IdSchema, alternativa: LetraSchema })).max(200),
});

export const DesempenhoTopicoSchema = z.object({
  disciplina: z.string(),
  topico: z.string(),
  acertos: z.number().int(),
  total: z.number().int(),
  percentual: z.number(),
});

export const ResultadoTentativaSchema = z.object({
  tentativaId: IdSchema,
  nota: z.number(),
  acertos: z.number().int(),
  total: z.number().int(),
  porTopico: z.array(DesempenhoTopicoSchema),
  alertaMonitoria: z.boolean(),
  limiar: z.number(),
  revisaoDisponivel: z.boolean(),
});

export const HistoricoItemSchema = z.object({
  id: IdSchema,
  simulado: z.string(),
  nota: z.number().nullable(),
  finalizadaEm: z.string().nullable(),
  alertaMonitoria: z.boolean(),
  revisaoDisponivel: z.boolean(),
});
export const HistoricoSchema = z.array(HistoricoItemSchema);

export const AlertaMonitoriaSchema = z.object({
  id: IdSchema,
  nota: z.number(),
  limiar: z.number(),
  status: z.enum(['PENDENTE', 'ATENDIDO']),
  criadoEm: z.string(),
  aluno: z.object({ nome: z.string(), matricula: z.string(), email: z.string() }),
  simulado: z.string(),
});
export const ListaAlertasSchema = z.array(AlertaMonitoriaSchema);

export const QuestaoRevisaoSchema = z.object({
  questaoId: IdSchema,
  enunciado: z.string(),
  disciplina: z.string(),
  topico: z.string(),
  alternativas: z.array(z.object({ letra: LetraSchema, texto: z.string() })),
  escolhida: LetraSchema.nullable(),
  correta: LetraSchema,
  justificativa: z.string().nullable(),
  acertou: z.boolean(),
});

export const RevisaoSchema = z.object({
  tentativaId: IdSchema,
  simulado: z.string(),
  nota: z.number(),
  questoes: z.array(QuestaoRevisaoSchema),
});

export type Aluno = z.infer<typeof AlunoSchema>;
export type SimuladoResumo = z.infer<typeof SimuladoResumoSchema>;
export type IniciarTentativaResposta = z.infer<typeof IniciarTentativaRespostaSchema>;
export type ResultadoTentativa = z.infer<typeof ResultadoTentativaSchema>;
export type HistoricoItem = z.infer<typeof HistoricoItemSchema>;
export type AlertaMonitoria = z.infer<typeof AlertaMonitoriaSchema>;
export type QuestaoRevisao = z.infer<typeof QuestaoRevisaoSchema>;
export type Revisao = z.infer<typeof RevisaoSchema>;

// ── Identidade institucional ─────────────────────────────────────
export const DOMINIO_ALUNO = 'aluno.ifpa.edu.br';

/**
 * Matrícula derivada do e-mail institucional: exatamente "matrícula@domínio", só dígitos.
 * Recusa subdomínios, sufixos, "+tag" e qualquer coisa fora do padrão.
 * Fonte única: o backend (autoridade) e o front (validação do formulário) usam esta função.
 */
export function matriculaDoEmail(email: string, dominio: string = DOMINIO_ALUNO): string | null {
  const partes = email.trim().toLowerCase().split('@');
  if (partes.length !== 2) return null;
  const [local, dom] = partes;
  if (dom !== dominio.toLowerCase()) return null;
  return /^\d{5,15}$/.test(local) ? local : null;
}

export const ConviteRespostaSchema = z.object({ mensagem: z.string() });
export const VERSAO_AVISO = 'v1';

export const AtualizarPerfilBodySchema = z.object({
  nome: z.string().trim().min(3, 'Informe o nome completo.').max(120, 'Nome muito longo.'),
});

export const CienciaBodySchema = z.object({
  versao: z.string().min(1).max(40),
});

export const ExcluirContaBodySchema = z.object({
  confirmacao: z.literal('EXCLUIR'),
});

export const DadosTitularSchema = z.object({
  geradoEm: z.string(),
  titular: z.object({
    id: IdSchema,
    nome: z.string(),
    matricula: z.string(),
    email: z.string(),
    papel: z.enum(['ALUNO', 'PROFESSOR']),
    criadoEm: z.string(),
    avisoVersao: z.string().nullable(),
    avisoAceitoEm: z.string().nullable(),
  }),
  tentativas: z.array(
    z.object({
      id: IdSchema,
      simulado: z.string(),
      iniciadaEm: z.string(),
      finalizadaEm: z.string().nullable(),
      status: z.string(),
      nota: z.number().nullable(),
      respostas: z.array(
        z.object({
          questaoId: IdSchema,
          alternativa: z.string(),
          correta: z.boolean().nullable(),
        }),
      ),
    }),
  ),
  alertas: z.array(
    z.object({
      id: IdSchema,
      nota: z.number(),
      limiar: z.number(),
      status: z.enum(['PENDENTE', 'ATENDIDO']),
      criadoEm: z.string(),
      atendidoEm: z.string().nullable(),
    }),
  ),
});

// ── Gestão: taxonomia, questões e importação em lote ─────────────
export const LETRAS = ['A', 'B', 'C', 'D', 'E'] as const;
export const DificuldadeSchema = z.enum(['FACIL', 'MEDIA', 'DIFICIL']);
export const StatusQuestaoSchema = z.enum(['RASCUNHO', 'ATIVA', 'ARQUIVADA']);
export const ErroApiSchema = z.object({
  erro: z.string(),
  codigo: z.string().optional(),
  problemas: z.array(z.string()).optional(),
  camposTravados: z.array(z.string()).optional(),
});

export const paginaDe = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ itens: z.array(item), total: z.number().int(), pagina: z.number().int(), limite: z.number().int() });

export const NomeTaxonomiaSchema = z
  .string({ required_error: 'Informe o nome.' })
  .transform((s) => s.trim().replace(/\s+/g, ' '))
  .pipe(z.string().min(2, 'O nome é muito curto.').max(80, 'O nome é muito longo.'));

const ConteudoQuestao = z.object({
  dificuldade: DificuldadeSchema,
  enunciado: z
    .string()
    .trim()
    .min(10, 'Enunciado muito curto (mínimo de 10 caracteres).')
    .max(4000, 'Enunciado muito longo (máximo de 4000 caracteres).'),
  alternativas: z
    .array(z.string().trim().min(1, 'Alternativa vazia.').max(1000, 'Alternativa muito longa (máximo de 1000 caracteres).'))
    .min(2, 'Informe ao menos 2 alternativas.')
    .max(5, 'No máximo 5 alternativas.'),
  correta: LetraSchema,
  justificativa: z.string().trim().max(2000, 'Justificativa muito longa (máximo de 2000 caracteres).').optional(),
  fonte: z.string().trim().max(300, 'Fonte muito longa (máximo de 300 caracteres).').optional(),
});

// Mesmas regras de domain/gestao/questao.ts: o teste "o schema e as regras de domínio concordam" vigia a divergência.
function refinarQuestao(q: { alternativas: string[]; correta: string }, ctx: z.RefinementCtx) {
  const indice = (LETRAS as readonly string[]).indexOf(q.correta);
  if (indice === -1 || indice >= q.alternativas.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['correta'], message: 'A alternativa correta não existe.' });
  }
  const normalizadas = q.alternativas.map((t) => t.trim().replace(/\s+/g, ' ').toLowerCase());
  if (new Set(normalizadas).size !== normalizadas.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['alternativas'], message: 'Há alternativas com o mesmo texto.' });
  }
}

export const QuestaoInputSchema = ConteudoQuestao.extend({ topicoId: IdSchema }).superRefine(refinarQuestao);

export const QuestaoAtualizarSchema = ConteudoQuestao.extend({
  topicoId: IdSchema,
  versao: z.number().int().min(1),
  confirmacaoEditorial: z.boolean().optional(),
}).superRefine(refinarQuestao);

export const LinhaLoteSchema = ConteudoQuestao.extend({
  disciplina: NomeTaxonomiaSchema,
  topico: NomeTaxonomiaSchema,
}).superRefine(refinarQuestao);

// As linhas são validadas uma a uma pelo serviço, para o relatório apontar a linha com problema.
export const LoteBodySchema = z.object({
  linhas: z.array(z.unknown()).min(1, 'Nenhuma questão encontrada.').max(100, 'Máximo de 100 questões por lote.'),
});

export const ErroLinhaSchema = z.object({ linha: z.number().int().min(1), problemas: z.array(z.string()) });

export const RelatorioLoteSchema = z.object({
  simulacao: z.boolean(),
  total: z.number().int(),
  validas: z.number().int(),
  erros: z.array(ErroLinhaSchema),
  criadas: z.number().int().optional(),
});

export const FiltroQuestoesSchema = z.object({
  pagina: z.coerce.number().int().min(1).default(1),
  limite: z.coerce.number().int().min(1).max(50).default(20),
  disciplinaId: IdSchema.optional(),
  topicoId: IdSchema.optional(),
  dificuldade: DificuldadeSchema.optional(),
  status: StatusQuestaoSchema.optional(),
  q: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((v) => v || undefined),
});

// A lista NUNCA traz o gabarito: só o detalhe traz.
export const QuestaoResumoGestaoSchema = z.object({
  id: IdSchema,
  topicoId: IdSchema,
  disciplina: z.string(),
  topico: z.string(),
  dificuldade: DificuldadeSchema,
  status: StatusQuestaoSchema,
  enunciadoResumo: z.string(),
  fonte: z.string().nullable(),
  usada: z.boolean(),
  versao: z.number().int(),
  atualizadoEm: z.string(),
});

export const PaginaQuestoesSchema = paginaDe(QuestaoResumoGestaoSchema);

export const QuestaoDetalheGestaoSchema = QuestaoResumoGestaoSchema.omit({ enunciadoResumo: true }).extend({
  enunciado: z.string(),
  alternativas: z.array(z.object({ letra: LetraSchema, texto: z.string() })),
  correta: LetraSchema,
  justificativa: z.string().nullable(),
  origemId: IdSchema.nullable(),
  emSimuladosPublicados: z.number().int(),
});

export const TopicoComContagemSchema = z.object({ id: IdSchema, nome: z.string(), totalQuestoes: z.number().int() });
export const DisciplinaComTopicosSchema = z.object({ id: IdSchema, nome: z.string(), topicos: z.array(TopicoComContagemSchema) });
export const ListaTaxonomiaSchema = z.array(DisciplinaComTopicosSchema);
export const NomeCriadoSchema = z.object({ id: IdSchema, nome: z.string() });
export const NovaDisciplinaBodySchema = z.object({ nome: NomeTaxonomiaSchema });
export const NovoTopicoBodySchema = z.object({ disciplinaId: IdSchema, nome: NomeTaxonomiaSchema });
export const RenomearBodySchema = z.object({ nome: NomeTaxonomiaSchema });

export type QuestaoInput = z.infer<typeof QuestaoInputSchema>;
export type QuestaoAtualizar = z.infer<typeof QuestaoAtualizarSchema>;
export type FiltroQuestoes = z.infer<typeof FiltroQuestoesSchema>;
export type RelatorioLote = z.infer<typeof RelatorioLoteSchema>;

// ── Gestão de simulados ──────────────────────────────────────────
export const StatusSimuladoSchema = z.enum(['RASCUNHO', 'PUBLICADO', 'ENCERRADO', 'ARQUIVADO']);
export const PoliticaRevisaoSchema = z.enum(['IMEDIATA', 'APOS_ENCERRAMENTO', 'NUNCA']);
export const CampoSimuladoSchema = z.enum([
  'titulo',
  'descricao',
  'duracaoMin',
  'abreEm',
  'fechaEm',
  'maxTentativas',
  'revisao',
  'questaoIds',
]);

const DataHoraSchema = z.string().datetime({ offset: true, message: 'Data e hora inválidas.' });

const BaseSimulado = z.object({
  titulo: z.string().trim().min(3, 'Informe um título.').max(120, 'Título muito longo (máximo de 120 caracteres).'),
  descricao: z.string().trim().max(500, 'Descrição muito longa (máximo de 500 caracteres).').optional(),
  duracaoMin: z
    .number({ invalid_type_error: 'Informe a duração em minutos.' })
    .int('A duração deve ser um número inteiro de minutos.')
    .min(5, 'A duração deve ficar entre 5 e 300 minutos.')
    .max(300, 'A duração deve ficar entre 5 e 300 minutos.'),
  abreEm: DataHoraSchema.optional(),
  fechaEm: DataHoraSchema.optional(),
  maxTentativas: z
    .number()
    .int()
    .min(1, 'O limite de tentativas deve ficar entre 1 e 20.')
    .max(20, 'O limite de tentativas deve ficar entre 1 e 20.')
    .optional(),
  revisao: PoliticaRevisaoSchema,
  questaoIds: z.array(IdSchema).max(100, 'Máximo de 100 questões.'),
});

function refinarSimulado(s: { abreEm?: string; fechaEm?: string; questaoIds: string[] }, ctx: z.RefinementCtx) {
  if (s.abreEm && s.fechaEm && Date.parse(s.fechaEm) <= Date.parse(s.abreEm)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['fechaEm'],
      message: 'O fechamento deve ser depois da abertura.',
    });
  }
  if (new Set(s.questaoIds).size !== s.questaoIds.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['questaoIds'], message: 'Há questões repetidas.' });
  }
}

export const SimuladoInputSchema = BaseSimulado.superRefine(refinarSimulado);

// PUT: o conteúdo enviado substitui o atual; o atualizadoEm lido na tela é a trava de edição simultânea.
export const SimuladoAtualizarSchema = BaseSimulado.extend({ atualizadoEm: DataHoraSchema }).superRefine(refinarSimulado);

export const FiltroSimuladosSchema = z.object({
  pagina: z.coerce.number().int().min(1).default(1),
  limite: z.coerce.number().int().min(1).max(50).default(20),
  status: StatusSimuladoSchema.optional(),
  q: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((v) => v || undefined),
});

export const SimuladoResumoGestaoSchema = z.object({
  id: IdSchema,
  titulo: z.string(),
  status: StatusSimuladoSchema,
  duracaoMin: z.number().int(),
  totalQuestoes: z.number().int(),
  abreEm: z.string().nullable(),
  fechaEm: z.string().nullable(),
  maxTentativas: z.number().int().nullable(),
  revisao: PoliticaRevisaoSchema,
  tentativas: z.number().int(),
  atualizadoEm: z.string(),
});

export const PaginaSimuladosSchema = paginaDe(SimuladoResumoGestaoSchema);

// As questões aparecem só em resumo: o gabarito não passa por esta tela.
export const SimuladoDetalheGestaoSchema = SimuladoResumoGestaoSchema.extend({
  descricao: z.string().nullable(),
  questoes: z.array(
    z.object({
      id: IdSchema,
      ordem: z.number().int(),
      disciplina: z.string(),
      topico: z.string(),
      dificuldade: DificuldadeSchema,
      status: StatusQuestaoSchema,
      enunciadoResumo: z.string(),
    }),
  ),
  camposTravados: z.array(CampoSimuladoSchema),
});

export type SimuladoInput = z.infer<typeof SimuladoInputSchema>;
export type SimuladoAtualizar = z.infer<typeof SimuladoAtualizarSchema>;
export type FiltroSimulados = z.infer<typeof FiltroSimuladosSchema>;