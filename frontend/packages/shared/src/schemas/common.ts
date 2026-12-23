import { z } from 'zod';
import { cleanCpfCnpj, isValidCpfCnpj, isValidCnj, onlyDigits } from '../validators';
import { isValidISODate } from '../dates';

/** Campos ausentes em PATCH não recebem defaults de criação. */
export function partialObject<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  const shape = {} as { [K in keyof T]: z.ZodUnion<[z.ZodUndefined, T[K]]> };
  for (const key of Object.keys(schema.shape) as (keyof T)[])
    shape[key] = z.union([z.undefined(), schema.shape[key]]);
  return z.object(shape).partial();
}

export const optStr = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v) => (v ? v : null));
export const optId = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ? v : null));
export const isoDate = z
  .string({ error: (issue) => (issue.input === undefined ? 'Obrigatório' : 'Data inválida') })
  .refine(isValidISODate, 'Data inválida');
export const optIsoDate = isoDate
  .optional()
  .nullable()
  .or(z.literal('').transform(() => null));
export const isoDateTime = z.string().datetime({ offset: true, message: 'Data/hora inválida' });
export const money = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === 'number' ? v.toFixed(2) : v))
  .refine((v) => /^-?\d+(\.\d{1,2})?$/.test(v), 'Valor inválido');
export const optMoney = money
  .optional()
  .nullable()
  .or(z.literal('').transform(() => null));
export const cpfCnpj = z
  .string()
  .optional()
  .nullable()
  .refine((v) => !v || isValidCpfCnpj(v), 'CPF/CNPJ inválido.')
  .transform((v) => (v ? cleanCpfCnpj(v) : null));
export const cnj = z
  .string()
  .optional()
  .nullable()
  .refine((v) => !v || isValidCnj(v), 'Número CNJ inválido')
  .transform((v) => (v ? onlyDigits(v) : null));

export const email = z.string().trim().toLowerCase().email('E-mail inválido.');
