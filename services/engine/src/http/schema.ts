import { z } from 'zod';

const BASE64 = /^[A-Za-z0-9+/\s]+={0,2}\s*$/;

/** Base64 → Buffer, recusando conteúdo vazio ou com caracteres fora do alfabeto. */
export const base64 = z.string({ error: 'Informe o arquivo em base64.' }).transform((value, ctx): Buffer => {
  const bytes = BASE64.test(value) ? Buffer.from(value, 'base64') : Buffer.alloc(0);
  if (!bytes.length) ctx.addIssue({ code: 'custom', message: 'Conteúdo base64 inválido.' });
  return bytes;
});

export const optionalBase64 = z.union([z.null(), base64]).optional().transform((value) => value ?? null);

const parseDate = (value: string, ctx: z.RefinementCtx): Date => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) ctx.addIssue({ code: 'custom', message: 'Data inválida.' });
  return date;
};

/** Data obrigatória em ISO 8601. */
export const isoDate = z.string({ error: 'Informe a data.' }).transform(parseDate);

/** Data opcional em ISO 8601; ausente vira `null`. */
export const nullableDate = z.union([z.null(), z.string().transform(parseDate)]).optional().transform((value) => value ?? null);

/** Texto opcional; ausente vira `null`. */
export const nullableString = z.string().nullish().transform((value) => value ?? null);

/** Número opcional; ausente vira `null`. */
export const nullableNumber = z.number().nullish().transform((value) => value ?? null);

/** Texto opcional; ausente vira `undefined`. */
export const optionalString = z.string().nullish().transform((value) => value ?? undefined);

/** Booleano opcional; ausente vira `undefined`. */
export const optionalBoolean = z.boolean().nullish().transform((value) => value ?? undefined);

/** Mapa de chave → valor. O PHP serializa o array associativo vazio como `[]`. */
export const record = <T extends z.ZodType>(value: T) =>
  z.preprocess((input) => (Array.isArray(input) && input.length === 0 ? {} : input), z.record(z.string(), value));

/** Objeto opcional; `[]` do PHP vale como ausente. */
export const optionalObject = <T extends z.ZodType>(object: T) =>
  z.preprocess((input) => (Array.isArray(input) && input.length === 0 ? undefined : input), object.nullish());
