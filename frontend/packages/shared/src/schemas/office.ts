import { z } from 'zod';
import { cpfCnpj, optStr } from './common';

// Schemas Zod do módulo "office" (Administração do escritório, Meu perfil).

export const addressSchema = z.object({
  type: z.string().default('BUSINESS'),
  zipCode: z.string().trim().min(1, 'Obrigatório'),
  street: z.string().trim().min(1, 'Obrigatório'),
  number: z.string().trim().min(1, 'Obrigatório'),
  district: z.string().trim().min(1, 'Obrigatório'),
  complement: optStr,
  city: z.string().trim().min(1, 'Obrigatório'),
  state: z.string().trim().min(1, 'Obrigatório'),
  country: z.string().trim().min(1, 'Obrigatório').default('Brasil'),
});

export const officeSchema = z.object({
  name: z.string({ error: 'Obrigatório' }).trim().min(2, 'Obrigatório'),
  document: cpfCnpj,
  oabNumber: optStr,
  ccm: optStr,
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email('E-mail inválido.')
    .optional()
    .nullable()
    .or(z.literal('').transform(() => null)),
  phone: optStr,
  website: optStr,
  address: addressSchema.nullable().optional(),
  practiceAreas: z.array(z.string().trim().min(1)).max(30).default([]),
});

// Campo em branco viraria 0 no coerce; o imposto de 0% tem de ser digitado.
const blankAsMissing = (v: unknown) => (v === null || (typeof v === 'string' && !v.trim()) ? undefined : v);
export const taxRuleSchema = z.object({
  name: z.string().trim().min(1, 'Obrigatório'),
  pct: z.preprocess(
    blankAsMissing,
    z.coerce.number({ error: 'Obrigatório' }).min(0, 'Valor inválido').max(100, 'Valor inválido'),
  ),
  minRetention: z.preprocess(
    blankAsMissing,
    z.coerce.number({ error: 'Obrigatório' }).min(0, 'Valor inválido'),
  ),
});

export const billingSettingsSchema = z.object({
  // Um abaixo do limite da coluna: a emissão da fatura já guarda o número seguinte.
  nextInvoiceNumber: z.coerce
    .number({ error: 'Obrigatório' })
    .int('Número inválido')
    .min(1, 'Número inválido')
    .max(2147483646, 'Informe um número de até 2.147.483.646'),
  serviceType: optStr.optional(),
  notes: z
    .string()
    .trim()
    .max(2000, 'Máximo de 2000 caracteres')
    .optional()
    .nullable()
    .transform((v) => (v ? v : null))
    .optional(),
  taxes: z.array(taxRuleSchema).max(10).default([]),
  simplesNacional: z.boolean().default(false),
});

// ---------------- Meu perfil ----------------
export const profileSchema = z.object({
  name: z.string({ error: 'Obrigatório' }).trim().min(2, 'Informe seu nome.').max(120),
  nickname: z
    .string()
    .trim()
    .max(60, 'Máximo de 60 caracteres')
    .optional()
    .nullable()
    .transform((v) => (v ? v : null)),
});
export type ProfileInput = z.infer<typeof profileSchema>;

/** Fusos exibidos no seletor da aba Agenda (Meu perfil). */
export const TIMEZONE_OPTIONS: { value: string; label: string }[] = [
  { value: 'America/Sao_Paulo', label: 'São Paulo, Sul e Sudeste do Brasil (BA, GO, DF, MG, ES)' },
  { value: 'America/Fortaleza', label: 'Fortaleza, Nordeste do Brasil (MA, PI, CE, RN, PB)' },
  { value: 'America/Recife', label: 'Recife (PE)' },
  { value: 'America/Maceio', label: 'Maceió (AL, SE)' },
  { value: 'America/Belem', label: 'Belém (PA, AP)' },
  { value: 'America/Araguaina', label: 'Araguaína (TO)' },
  { value: 'America/Cuiaba', label: 'Cuiabá (MT)' },
  { value: 'America/Campo_Grande', label: 'Campo Grande (MS)' },
  { value: 'America/Manaus', label: 'Manaus (AM)' },
  { value: 'America/Porto_Velho', label: 'Porto Velho (RO)' },
  { value: 'America/Boa_Vista', label: 'Boa Vista (RR)' },
  { value: 'America/Rio_Branco', label: 'Rio Branco (AC)' },
  { value: 'America/Noronha', label: 'Fernando de Noronha' },
];
