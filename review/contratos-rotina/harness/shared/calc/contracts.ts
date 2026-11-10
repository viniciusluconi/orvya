import { z } from 'zod';
import type { CalculationInput, CalculationResult } from './engine/types';
export interface ComputeResponse {
  input: CalculationInput;
  result: CalculationResult;
  computedAt: string;
  indexVersions: Record<string, number>;
}
export const calculationEnvelopeSchema = z.object({
  input: z.unknown(),
  expectedUpdatedAt: z.string().datetime().optional(),
  matterId: z.string().min(1).max(64).nullish(),
  contactId: z.string().min(1).max(64).nullish(),
});
export const calculationListSchema = z.object({
  q: z.string().max(400).optional(),
  status: z.enum(['DRAFT', 'COMPUTED', 'STALE']).optional(),
  matterId: z.string().optional(),
  contactId: z.string().optional(),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export const manualIndexSchema = z.object({
  competence: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  value: z
    .string()
    .regex(/^-?\d{1,2}(\.\d{1,4})?$/)
    .refine((v) => Math.abs(Number(v)) <= 30, 'Informe uma variação entre -30 e 30.'),
});
