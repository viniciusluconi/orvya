import { z } from 'zod';
import { PUBLIC_COURTS, PUBLIC_GRADES, PUBLIC_SYSTEMS } from './courts';
import { isDateKey } from '../../lib/dates';
import { PUBLIC_ERROR_MESSAGES, type PublicCourtErrorCode, type PublicProcess } from './types';

const localAt = z
  .string()
  .refine(
    (value) =>
      isDateKey(value.slice(0, 10)) &&
      /^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?)?$/.test(value),
  );
/** Allowlist da coleta pública; metadados privados e respostas brutas nunca entram no cache. */
export const publicProcessSchema = z.object({
  court: z.enum(PUBLIC_COURTS),
  system: z.enum(PUBLIC_SYSTEMS),
  number: z.string().max(30),
  digits: z.string().regex(/^\d{20}$/),
  filedAt: localAt.nullable(),
  status: z.string().max(500).nullable(),
  division: z.string().max(1000).nullable(),
  judge: z.string().max(500).nullable(),
  classe: z.string().max(1000).nullable(),
  classCode: z.number().int().nonnegative().nullable().optional(),
  subjects: z
    .array(
      z.object({
        name: z.string().max(1000),
        path: z.array(z.string().max(1000)),
        main: z.boolean(),
        code: z.number().int().nonnegative().nullable().optional(),
      }),
    )
    .max(500),
  parties: z
    .array(
      z.object({
        name: z.string().max(1000),
        pole: z.enum(['ACTIVE', 'PASSIVE', 'THIRD']),
        role: z.string().max(500).nullable(),
        kind: z.enum(['INDIVIDUAL', 'COMPANY']).nullable(),
        document: z.string().regex(/^(\d{11}|[0-9A-Z]{12}\d{2})$/).nullable(),
        documentPrefix: z.string().max(14).nullable(),
        lawyers: z
          .array(
            z.object({
              name: z.string().max(1000),
              oab: z.string().max(100).nullable(),
            }),
          )
          .max(500),
      }),
    )
    .max(1000),
  claimAmount: z.number().nonnegative().nullable(),
  movements: z
    .array(
      z.object({
        key: z.string().max(300),
        at: localAt,
        description: z.string().max(10000),
        sequence: z.number().int().nonnegative().nullable(),
        movedBy: z.string().max(1000).nullable().optional(),
        detail: z.string().max(10000).nullable(),
        grade: z.enum(PUBLIC_GRADES).optional(),
        system: z.enum(PUBLIC_SYSTEMS).optional(),
      }),
    )
    .max(100000),
  movementsComplete: z.boolean(),
  partialReason: z.string().max(300).nullable().optional(),
  movementsCursor: z.string().max(600).nullable().optional(),
  movementsRetry: z.boolean().optional(),
  appealError: z
    .string()
    .refine((code): code is PublicCourtErrorCode => code in PUBLIC_ERROR_MESSAGES)
    .nullable()
    .optional(),
  grade: z.enum(PUBLIC_GRADES).optional(),
  appellate: z
    .object({
      grade: z.enum(['G2', 'TR']),
      system: z.enum(PUBLIC_SYSTEMS),
      division: z.string().max(1000).nullable(),
      judge: z.string().max(500).nullable(),
      classe: z.string().max(1000).nullable(),
      status: z.string().max(500).nullable(),
      filedAt: localAt.nullable(),
    })
    .nullable()
    .optional(),
});

export function readPublicProcess(value: unknown): PublicProcess | null {
  const parsed = publicProcessSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
