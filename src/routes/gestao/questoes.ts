import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config';
import {
  FiltroQuestoesSchema,
  IdSchema,
  LoteBodySchema,
  QuestaoAtualizarSchema,
  QuestaoInputSchema,
} from '../../contracts';
import { criarLimitePorUsuario } from '../../middleware/limites';
import * as questoes from '../../services/gestao/questoes';

const limiteLote = criarLimitePorUsuario({ limite: config.RATE_LIMIT_SENSIVEL_POR_MIN });
const SimularSchema = z.object({ simular: z.enum(['true', 'false']).default('false') });

export const questoesRouter = Router();

questoesRouter.get('/', async (req, res) => {
  res.json(await questoes.listarQuestoes(FiltroQuestoesSchema.parse(req.query)));
});

questoesRouter.post('/lote', limiteLote, async (req, res) => {
  const { linhas } = LoteBodySchema.parse(req.body);
  const simular = SimularSchema.parse(req.query).simular === 'true';
  const { relatorio, gravou } = await questoes.importarLote(linhas, simular, req.aluno!.id);
  res.status(simular ? 200 : gravou ? 201 : 422).json(relatorio);
});

questoesRouter.post('/', async (req, res) => {
  res.status(201).json(await questoes.criarQuestao(QuestaoInputSchema.parse(req.body), req.aluno!.id));
});

questoesRouter.get('/:id', async (req, res) => {
  res.json(await questoes.obterQuestao(IdSchema.parse(req.params.id)));
});

questoesRouter.put('/:id', async (req, res) => {
  res.json(
    await questoes.atualizarQuestao(
      IdSchema.parse(req.params.id),
      QuestaoAtualizarSchema.parse(req.body),
      req.aluno!.id,
    ),
  );
});

questoesRouter.delete('/:id', async (req, res) => {
  await questoes.excluirQuestao(IdSchema.parse(req.params.id), req.aluno!.id);
  res.status(204).end();
});

questoesRouter.post('/:id/duplicar', async (req, res) => {
  res.status(201).json(await questoes.duplicarQuestao(IdSchema.parse(req.params.id), req.aluno!.id));
});

questoesRouter.post('/:id/arquivar', async (req, res) => {
  res.json(await questoes.arquivarQuestao(IdSchema.parse(req.params.id), req.aluno!.id));
});

questoesRouter.post('/:id/desarquivar', async (req, res) => {
  res.json(await questoes.desarquivarQuestao(IdSchema.parse(req.params.id), req.aluno!.id));
});