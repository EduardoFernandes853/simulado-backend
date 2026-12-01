import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { registrarErro } from '../observabilidade';

export class ErroHttp extends Error {
  constructor(
    public readonly status: number,
    mensagem: string,
    public readonly codigo?: string,
    public readonly extra?: Record<string, unknown>,
  ) {
    super(mensagem);
  }
}

const corpoDe = (e: ErroHttp) => ({
  erro: e.message,
  ...(e.codigo ? { codigo: e.codigo } : {}),
  ...(e.extra ?? {}),
});

const MENSAGEM_PRISMA: Record<string, string> = {
  P2002: 'Registro já existe.',
  P2003: 'Registro em uso e não pode ser removido.',
  P2025: 'Registro não encontrado.',
};

// Erros de bibliotecas (ex.: body-parser) trazem o status em err.status.
function statusDeBiblioteca(err: unknown): number | null {
  if (typeof err !== 'object' || err === null) return null;
  const { status, statusCode } = err as { status?: unknown; statusCode?: unknown };
  const s = status ?? statusCode;
  return typeof s === 'number' && Number.isInteger(s) && s >= 400 && s <= 599 ? s : null;
}

/** Fonte única de "qual status HTTP este erro vira": a resposta e o monitoramento usam a mesma regra. */
export function statusHttpDoErro(err: unknown): number {
  if (err instanceof ZodError || err instanceof SyntaxError) return 400;
  if (err instanceof ErroHttp) return err.status;
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002' || err.code === 'P2003') return 409;
    if (err.code === 'P2025') return 404;
    return 500;
  }
  return statusDeBiblioteca(err) ?? 500;
}

export function tratarErros(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  const status = statusHttpDoErro(err);

  if (status >= 500) {
    console.error(err); // detalhes só no log do servidor
    registrarErro(err);
    res.status(status).json(err instanceof ErroHttp ? corpoDe(err) : { erro: 'Erro interno no servidor.' });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({ erro: 'Dados inválidos.', campos: err.flatten().fieldErrors });
    return;
  }
  if (err instanceof SyntaxError) {
    res.status(400).json({ erro: 'JSON inválido.' });
    return;
  }
  if (err instanceof ErroHttp) {
    res.status(err.status).json(corpoDe(err));
    return;
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    res.status(status).json({ erro: MENSAGEM_PRISMA[err.code] ?? 'Requisição inválida.' });
    return;
  }
  res.status(status).json({ erro: status === 413 ? 'Corpo da requisição grande demais.' : 'Requisição inválida.' });
}