import { z } from 'zod';
import { isValidCpfCnpj, isValidCnj, onlyDigits } from '../validators';
import { isValidISODate } from '../dates';

/** Campos ausentes em PATCH não recebem defaults de criação. */
export function partialObject<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  const shape = {} as { [K in keyof T]: z.ZodUnion<[z.ZodUndefined, T[K]]> };
  for (const key of Object.keys(schema.shape) as (keyof T)[]) shape[key] = z.union([z.undefined(), schema.shape[key]]);
  return z.object(shape).partial();
}

// Helpers de validação com mensagens pt-BR reutilizados por todos os módulos.
export const req = (label = 'Campo') => z.string({ error: `${label} é obrigatório` }).trim().min(1, 'Obrigatório');
export const optStr = z.string().trim().optional().nullable().transform((v) => (v ? v : null));
export const id = z.string().min(1, 'Obrigatório');
export const optId = z.string().optional().nullable().transform((v) => (v ? v : null));
export const isoDate = z.string({ error: (issue) => issue.input === undefined ? 'Obrigatório' : 'Data inválida' }).refine(isValidISODate, 'Data inválida');
export const optIsoDate = isoDate.optional().nullable().or(z.literal('').transform(() => null));
export const isoDateTime = z.string().datetime({ offset: true, message: 'Data/hora inválida' });
export const money = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === 'number' ? v.toFixed(2) : v))
  .refine((v) => /^-?\d+(\.\d{1,2})?$/.test(v), 'Valor inválido');
export const optMoney = money.optional().nullable().or(z.literal('').transform(() => null));
export const cpfCnpj = z
  .string()
  .optional()
  .nullable()
  .refine((v) => !v || isValidCpfCnpj(v), 'CPF/CNPJ inválido.')
  .transform((v) => (v ? onlyDigits(v) : null));
export const cnj = z
  .string()
  .optional()
  .nullable()
  .refine((v) => !v || isValidCnj(v), 'Número CNJ inválido')
  .transform((v) => (v ? onlyDigits(v) : null));

export const email = z.string().trim().toLowerCase().email('E-mail inválido.');

export const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(25),
  cursor: z.string().optional(),
  q: z.string().optional(),
  sort: z.string().optional(),
});
export type ListQuery = z.infer<typeof listQuery>;

/** Controllers legados com filtros textuais/CSV não aceitam objetos ou parâmetros repetidos. */
export const flatQuerySchema = z.record(z.string(), z.string());
