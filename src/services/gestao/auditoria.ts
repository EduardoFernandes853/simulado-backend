import type { Prisma } from '@prisma/client';

export type Tx = Prisma.TransactionClient;

export async function auditar(
  tx: Tx,
  atorId: string,
  acao: string,
  entidade: string,
  entidadeId: string,
  detalhe?: Prisma.InputJsonValue,
): Promise<void> {
  await tx.auditoria.create({
    data: { atorId, acao, entidade, entidadeId, ...(detalhe !== undefined ? { detalhe } : {}) },
  });
}