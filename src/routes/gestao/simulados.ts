import { Router } from 'express';
import { FiltroSimuladosSchema, IdSchema, SimuladoAtualizarSchema, SimuladoInputSchema } from '../../contracts';
import * as simulados from '../../services/gestao/simulados';

export const simuladosGestaoRouter = Router();

simuladosGestaoRouter.get('/', async (req, res) => {
  res.json(await simulados.listarSimulados(FiltroSimuladosSchema.parse(req.query)));
});

simuladosGestaoRouter.post('/', async (req, res) => {
  res.status(201).json(await simulados.criarSimulado(SimuladoInputSchema.parse(req.body), req.aluno!.id));
});

simuladosGestaoRouter.get('/:id', async (req, res) => {
  res.json(await simulados.obterSimulado(IdSchema.parse(req.params.id)));
});

simuladosGestaoRouter.put('/:id', async (req, res) => {
  res.json(
    await simulados.atualizarSimulado(
      IdSchema.parse(req.params.id),
      SimuladoAtualizarSchema.parse(req.body),
      req.aluno!.id,
    ),
  );
});

simuladosGestaoRouter.delete('/:id', async (req, res) => {
  await simulados.excluirSimulado(IdSchema.parse(req.params.id), req.aluno!.id);
  res.status(204).end();
});

simuladosGestaoRouter.post('/:id/publicar', async (req, res) => {
  res.json(await simulados.publicarSimulado(IdSchema.parse(req.params.id), req.aluno!.id));
});

simuladosGestaoRouter.post('/:id/encerrar', async (req, res) => {
  res.json(await simulados.encerrarSimulado(IdSchema.parse(req.params.id), req.aluno!.id));
});

simuladosGestaoRouter.post('/:id/arquivar', async (req, res) => {
  res.json(await simulados.arquivarSimulado(IdSchema.parse(req.params.id), req.aluno!.id));
});

simuladosGestaoRouter.post('/:id/duplicar', async (req, res) => {
  res.status(201).json(await simulados.duplicarSimulado(IdSchema.parse(req.params.id), req.aluno!.id));
});