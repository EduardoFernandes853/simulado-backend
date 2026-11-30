import { Router } from 'express';
import { IdSchema, NovaDisciplinaBodySchema, NovoTopicoBodySchema, RenomearBodySchema } from '../../contracts';
import * as taxonomia from '../../services/gestao/taxonomia';

export const disciplinasRouter = Router();

disciplinasRouter.get('/', async (_req, res) => {
  res.json(await taxonomia.listarTaxonomia());
});

disciplinasRouter.post('/', async (req, res) => {
  const { nome } = NovaDisciplinaBodySchema.parse(req.body);
  res.status(201).json(await taxonomia.criarDisciplina(nome, req.aluno!.id));
});

disciplinasRouter.patch('/:id', async (req, res) => {
  const { nome } = RenomearBodySchema.parse(req.body);
  res.json(await taxonomia.renomearDisciplina(IdSchema.parse(req.params.id), nome, req.aluno!.id));
});

disciplinasRouter.delete('/:id', async (req, res) => {
  await taxonomia.excluirDisciplina(IdSchema.parse(req.params.id), req.aluno!.id);
  res.status(204).end();
});

export const topicosRouter = Router();

topicosRouter.post('/', async (req, res) => {
  const { disciplinaId, nome } = NovoTopicoBodySchema.parse(req.body);
  res.status(201).json(await taxonomia.criarTopico(disciplinaId, nome, req.aluno!.id));
});

topicosRouter.patch('/:id', async (req, res) => {
  const { nome } = RenomearBodySchema.parse(req.body);
  res.json(await taxonomia.renomearTopico(IdSchema.parse(req.params.id), nome, req.aluno!.id));
});

topicosRouter.delete('/:id', async (req, res) => {
  await taxonomia.excluirTopico(IdSchema.parse(req.params.id), req.aluno!.id);
  res.status(204).end();
});