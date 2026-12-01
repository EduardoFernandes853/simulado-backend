import { Router } from 'express';
import { config } from '../config';
import { IdSchema } from '../contracts';
import { requireAuth } from '../middleware/auth';
import { criarLimitePorUsuario } from '../middleware/limites';
import { iniciarTentativa, listarSimuladosDoAluno } from '../services/provas';

const limiteEscrita = criarLimitePorUsuario({ limite: config.RATE_LIMIT_ESCRITA_POR_MIN });

export const simuladosRouter = Router();
simuladosRouter.use(requireAuth);

simuladosRouter.get('/', async (req, res) => {
  res.json(await listarSimuladosDoAluno(req.aluno!.id));
});

simuladosRouter.post('/:id/tentativas', limiteEscrita, async (req, res) => {
  const { retomada, resposta } = await iniciarTentativa(req.aluno!.id, IdSchema.parse(req.params.id));
  res.status(retomada ? 200 : 201).json(resposta);
});