import { z } from 'zod';
import { partialObject, cpfCnpj, email, money } from './common';

// Schemas Zod do Console Admin (doc 05 §4 e §7.2).

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo de ${max} caracteres.`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/;
export const PLATFORM_ROLE_LABEL: Record<string, string> = {
  NONE: '—',
  SUPPORT: 'Suporte',
  SUPER_ADMIN: 'Super Admin',
};
export const SUSPEND_REASON_LABEL: Record<string, string> = {
  DELINQUENCY: 'Inadimplência',
  ABUSE: 'Abuso/violação de termos',
  CUSTOMER_REQUEST: 'Solicitação do cliente',
  OTHER: 'Outro',
  TRIAL_EXPIRED: 'Teste grátis encerrado',
};
export const LIMIT_LABEL: Record<string, string> = {
  maxUsers: 'Usuários',
  monitoredLawsuits: 'Processos monitorados',
  publicationNames: 'Nomes de publicação',
};

export const tenantCreateSchema = z
  .object({
    name: z.string().trim().min(2, 'Informe o nome (mín. 2 caracteres).').max(120),
    slug: z
      .string()
      .trim()
      .regex(SLUG_RE, 'Use letras minúsculas, números e hífen (3 a 48 caracteres).')
      .optional()
      .nullable()
      .or(z.literal('').transform(() => null)),
    document: cpfCnpj,
    email: email
      .optional()
      .nullable()
      .or(z.literal('').transform(() => null)),
    phone: optText(20),
    planCode: z.string().min(1, 'Selecione um plano.'),
    cycle: z.enum(['MONTHLY', 'YEARLY']).default('MONTHLY'),
    initialState: z.object({
      mode: z.enum(['TRIAL', 'COMPLIMENTARY', 'PAID']).default('TRIAL'),
      trialDays: z.coerce
        .number()
        .int()
        .min(1, 'Mínimo 1 dia.')
        .max(365, 'Máximo 365 dias.')
        .optional()
        .nullable(),
    }),
    owner: z.object({
      mode: z.enum(['EXISTING', 'INVITE']),
      userId: z.string().optional().nullable(),
      email: z.string().trim().toLowerCase().optional().nullable(),
      name: z.string().trim().optional().nullable(),
    }),
    internalNotes: optText(2000),
  })
  .superRefine((v, ctx) => {
    if (v.initialState.mode === 'PAID' && !v.document)
      ctx.addIssue({
        code: 'custom',
        path: ['document'],
        message: 'Informe o CPF/CNPJ para emitir a cobrança.',
      });
    if (v.owner.mode === 'EXISTING' && !v.owner.userId && !v.owner.email)
      ctx.addIssue({ code: 'custom', path: ['owner', 'email'], message: 'Selecione o titular.' });
    if (v.owner.mode === 'INVITE') {
      if (!v.owner.name || v.owner.name.length < 2)
        ctx.addIssue({ code: 'custom', path: ['owner', 'name'], message: 'Informe o nome do titular.' });
      if (!v.owner.email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.owner.email))
        ctx.addIssue({ code: 'custom', path: ['owner', 'email'], message: 'E-mail inválido.' });
    }
  });

export const planPriceSchema = z.object({
  cycle: z.enum(['MONTHLY', 'YEARLY']),
  value: money,
  promoValue: money.optional().nullable(),
  promoEndsAt: z.iso.datetime({ offset: true }).optional().nullable(),
});
export const planAddonSchema = z.object({
  type: z.enum(['EXTRA_USER']),
  included: z.coerce.number().int().min(0),
  maxQuantity: z.coerce.number().int().min(0),
  unitPrice: money,
});
export const planInputSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Z0-9_]{2,32}$/, 'Use 2 a 32 caracteres: A–Z, 0–9 e _.')
    .optional(),
  name: z.string().trim().min(2, 'Informe o nome.').max(60),
  description: optText(500),
  audience: optText(120),
  isPublic: z.boolean().default(true),
  isActive: z.boolean().default(true),
  trialDays: z.coerce.number().int().min(0).max(365).default(10),
  maxUsers: z.coerce.number().int().min(1, 'Mínimo 1.'),
  monitoredLawsuits: z.coerce.number().int().min(0),
  publicationNames: z.coerce.number().int().min(0),
  features: z.record(z.string(), z.boolean()).default({}),
  prices: z.array(planPriceSchema).min(1, 'Informe ao menos um preço.'),
  addons: z.array(planAddonSchema).default([]),
});
export const planUpdateSchema = partialObject(planInputSchema).extend({
  applyPriceToExisting: z.boolean().optional(),
});
