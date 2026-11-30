import { Router } from 'express';
import { exigirProfessor, requireAuth } from '../../middleware/auth';
import { questoesRouter } from './questoes';
import { disciplinasRouter, topicosRouter } from './taxonomia';

export const gestaoRouter = Router();

gestaoRouter.use(requireAuth, exigirProfessor);
gestaoRouter.use('/disciplinas', disciplinasRouter);
gestaoRouter.use('/topicos', topicosRouter);
gestaoRouter.use('/questoes', questoesRouter);