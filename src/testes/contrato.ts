import type { ZodTypeAny, z } from 'zod';

/** Valida contra o schema E reprova campo extra (z.object descarta extras em silêncio). */
export function exigirContrato<S extends ZodTypeAny>(schema: S, corpo: unknown): z.infer<S> {
  const r = schema.safeParse(corpo);
  if (!r.success) throw new Error(`Resposta fora do contrato:\n${JSON.stringify(r.error.issues, null, 2)}`);
  expect(r.data).toEqual(corpo);
  return r.data;
}