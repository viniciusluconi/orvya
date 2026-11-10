import { z } from 'zod';
import { PLATFORM_AREAS } from '../permissions';
import { partialObject, cpfCnpj, email, money, optIsoDate } from './common';

// Schemas Zod do painel Super Admin (doc 05 §4 e §7.2).

const optText = (max: number) => z.string().trim().max(max, `Máximo de ${max} caracteres.`).optional().nullable().transform((v) => (v ? v : null));
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/;
export const PLATFORM_ROLE_LABEL: Record<string, string> = { NONE: '—', SUPPORT: 'Suporte', SUPER_ADMIN: 'Super Admin' };
export const SUSPEND_REASONS = ['DELINQUENCY', 'ABUSE', 'CUSTOMER_REQUEST', 'OTHER'] as const;
export const SUSPEND_REASON_LABEL: Record<string, string> = {
  DELINQUENCY: 'Inadimplência',
  ABUSE: 'Abuso/violação de termos',
  CUSTOMER_REQUEST: 'Solicitação do cliente',
  OTHER: 'Outro',
  TRIAL_EXPIRED: 'Trial expirado',
};
export const LIMIT_KEYS = ['maxUsers', 'storageBytes', 'monitoredLawsuits', 'publicationNames'] as const;
export const LIMIT_LABEL: Record<string, string> = {
  maxUsers: 'Usuários',
  storageBytes: 'Armazenamento',
  monitoredLawsuits: 'Processos monitorados',
  publicationNames: 'Nomes de publicação',
};

export const tenantCreateSchema = z
  .object({
    name: z.string().trim().min(2, 'Informe o nome (mín. 2 caracteres).').max(120),
    slug: z.string().trim().regex(SLUG_RE, 'Use letras minúsculas, números e hífen (3 a 48 caracteres).').optional().nullable().or(z.literal('').transform(() => null)),
    document: cpfCnpj,
    email: email.optional().nullable().or(z.literal('').transform(() => null)),
    phone: optText(20),
    planCode: z.string().min(1, 'Selecione um plano.'),
    cycle: z.enum(['MONTHLY', 'YEARLY']).default('MONTHLY'),
    initialState: z.object({
      mode: z.enum(['TRIAL', 'COMPLIMENTARY', 'PAID']).default('TRIAL'),
      trialDays: z.coerce.number().int().min(1, 'Mínimo 1 dia.').max(365, 'Máximo 365 dias.').optional().nullable(),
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
      ctx.addIssue({ code: 'custom', path: ['document'], message: 'Informe o CPF/CNPJ para emitir a cobrança.' });
    if (v.owner.mode === 'EXISTING' && !v.owner.userId && !v.owner.email)
      ctx.addIssue({ code: 'custom', path: ['owner', 'email'], message: 'Selecione o titular.' });
    if (v.owner.mode === 'INVITE') {
      if (!v.owner.name || v.owner.name.length < 2) ctx.addIssue({ code: 'custom', path: ['owner', 'name'], message: 'Informe o nome do titular.' });
      if (!v.owner.email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.owner.email)) ctx.addIssue({ code: 'custom', path: ['owner', 'email'], message: 'E-mail inválido.' });
    }
  });
export type TenantCreateInput = z.infer<typeof tenantCreateSchema>;

const tenantAddressSchema = z
  .object({
    type: optText(30),
    postalCode: optText(9),
    street: optText(200),
    number: optText(20),
    complement: optText(100),
    district: optText(100),
    city: optText(100),
    state: optText(2),
    country: optText(60),
  })
  .partial();

export const tenantUpdateSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome (mín. 2 caracteres).').max(120).optional(),
  slug: z.string().trim().regex(SLUG_RE, 'Use letras minúsculas, números e hífen (3 a 48 caracteres).').optional(),
  document: cpfCnpj,
  oabNumber: optText(40),
  ccm: optText(40),
  email: email.optional().nullable().or(z.literal('').transform(() => null)),
  phone: optText(40),
  website: optText(200),
  address: tenantAddressSchema.optional().nullable(),
  timezone: z.string().optional(),
  internalNotes: optText(2000),
});

export const suspendSchema = z.object({ reason: z.enum(SUSPEND_REASONS), detail: optText(1000), notify: z.boolean().default(true) });
export const reactivateSchema = z.object({
  graceDays: z.coerce.number().int().min(0).max(60).optional().nullable(),
  planCode: z.string().optional().nullable(),
  cycle: z.enum(['MONTHLY', 'YEARLY']).optional().nullable(),
});
export const trialExtensionSchema = z.object({ days: z.coerce.number().int().min(1, 'Mínimo 1 dia.').max(90, 'Máximo 90 dias.'), reason: optText(500) });
const limitValue = z.object({ value: z.coerce.number().min(0), expiresAt: optIsoDate }).nullable();
export const tenantLimitsSchema = z.object({
  limits: z.object(Object.fromEntries(LIMIT_KEYS.map((k) => [k, limitValue.optional()])) as Record<(typeof LIMIT_KEYS)[number], z.ZodOptional<typeof limitValue>>),
  reason: optText(500),
});
export const transferOwnershipSchema = z.object({ newOwnerUserId: z.string().min(1, 'Selecione o novo titular.') });
export const memberAddSchema = z.object({
  email,
  name: optText(120),
  profile: z.enum(['COLLABORATOR', 'SUPERVISED_LAWYER', 'AUTONOMOUS_LAWYER', 'COORDINATOR']).default('COLLABORATOR'),
  isAdmin: z.boolean().default(false),
  canAccessFinancial: z.boolean().default(false),
  canAccessHonoraries: z.boolean().default(false),
  exceedLimit: z.boolean().default(false),
});
export const memberUpdateSchema = z.object({
  profile: z.enum(['COLLABORATOR', 'SUPERVISED_LAWYER', 'AUTONOMOUS_LAWYER', 'COORDINATOR']).optional(),
  isAdmin: z.boolean().optional(),
  canAccessFinancial: z.boolean().optional(),
  canAccessHonoraries: z.boolean().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
});
export const tenantDeleteSchema = z.object({
  confirmName: z.string().min(1, 'Digite o nome do escritório.'),
  reason: z.string().trim().min(10, 'Informe o motivo (mín. 10 caracteres).').max(500),
  skipExport: z.boolean().default(false),
});
export const impersonateSchema = z.object({
  mode: z.enum(['READ_WRITE', 'READ_ONLY']).default('READ_WRITE'),
  reason: z.string().trim().min(10, 'Informe o motivo (mín. 10 caracteres).').max(500),
  minutes: z.coerce.number().int().min(5).max(120).default(60),
  targetUserId: z.string().optional().nullable(),
});
export const exportRequestSchema = z.object({ includeFiles: z.boolean().default(true) });

export const userUpdateSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome.').max(120).optional(),
  email: email.optional(),
  isActive: z.boolean().optional(),
});
export const passwordResetDeliverySchema = z.object({ delivery: z.enum(['EMAIL', 'LINK']).default('EMAIL') });
export const revokeSessionsSchema = z.object({ sessionId: z.string().optional().nullable() });
export const platformAreasSchema = z.array(z.enum(PLATFORM_AREAS)).min(1, 'Selecione ao menos uma área.').max(PLATFORM_AREAS.length).refine((areas) => new Set(areas).size === areas.length, 'Não repita áreas de acesso.');
export const adminGrantSchema = z.object({ email, name: optText(120), role: z.enum(['SUPER_ADMIN', 'SUPPORT']).default('SUPER_ADMIN'), platformAreas: platformAreasSchema.default([...PLATFORM_AREAS]) });
export const adminRoleSchema = z.object({ role: z.enum(['SUPER_ADMIN', 'SUPPORT']), platformAreas: platformAreasSchema.optional() });

export const planPriceSchema = z.object({ cycle: z.enum(['MONTHLY', 'YEARLY']), value: money, promoValue: money.optional().nullable(), promoEndsAt: z.iso.datetime({ offset: true }).optional().nullable() });
export const planAddonSchema = z.object({
  type: z.enum(['WHATSAPP_INTEGRATION', 'EXTRA_USER', 'EXTRA_STORAGE']),
  included: z.coerce.number().int().min(0),
  maxQuantity: z.coerce.number().int().min(0),
  unitPrice: money,
});
export const planInputSchema = z.object({
  code: z.string().trim().regex(/^[A-Z0-9_]{2,32}$/, 'Use 2 a 32 caracteres: A–Z, 0–9 e _.').optional(),
  name: z.string().trim().min(2, 'Informe o nome.').max(60),
  description: optText(500),
  audience: optText(120),
  highlightTag: optText(40),
  isPublic: z.boolean().default(true),
  isActive: z.boolean().default(true),
  trialDays: z.coerce.number().int().min(0).max(365).default(10),
  maxSignatureSends: z.coerce.number().int().min(-1).default(-1),
  maxUsers: z.coerce.number().int().min(1, 'Mínimo 1.'),
  storageGb: z.coerce.number().min(0.1, 'Mínimo 0,1 GB.'),
  monitoredLawsuits: z.coerce.number().int().min(0),
  publicationNames: z.coerce.number().int().min(0),
  whatsappEnabled: z.boolean().default(false),
  features: z.record(z.string(), z.boolean()).default({}),
  prices: z.array(planPriceSchema).min(1, 'Informe ao menos um preço.'),
  addons: z.array(planAddonSchema).default([]),
});
export type PlanInput = z.infer<typeof planInputSchema>;
export const planUpdateSchema = partialObject(planInputSchema).extend({ applyPriceToExisting: z.boolean().optional() });
export const planDuplicateSchema = z.object({ code: z.string().trim().regex(/^[A-Z0-9_]{2,32}$/, 'Use 2 a 32 caracteres: A–Z, 0–9 e _.').optional(), name: z.string().trim().min(2).max(60) });
export const planReorderSchema = z.object({ ids: z.array(z.string()).min(1) });

export const featureFlagCreateSchema = z.object({
  key: z.string().trim().regex(/^[a-zA-Z0-9]+(\.[a-zA-Z0-9_]+)*$/, 'Chave inválida (ex.: modulo.recurso).'),
  description: optText(200),
  enabledGlobal: z.boolean().default(false),
});
export const featureFlagUpdateSchema = z.object({ description: optText(200), enabledGlobal: z.boolean().optional() });
export const featureFlagOverrideSchema = z.object({ enabled: z.boolean().nullable() });

export const settingValueSchema = z.object({ value: z.any() });
export const smtpSettingsSchema = z.object({
  host: z.string().trim().min(1, 'Informe o servidor SMTP.'),
  port: z.coerce.number().int().min(1).max(65535).default(587),
  security: z.enum(['STARTTLS', 'TLS', 'NONE']).default('STARTTLS'),
  user: optText(200),
  password: optText(300),
  fromName: z.string().trim().min(1).default('Orvya'),
  fromEmail: email,
});
export const smtpTestSchema = z.object({ to: email });
/** Armazenamento de arquivos em Amazon S3 ou compatível (Super Admin › Integrações). Chave secreta em branco mantém a atual. */
export const storageS3SettingsSchema = z.object({
  endpoint: z
    .string()
    .trim()
    .max(300)
    .optional()
    .nullable()
    .transform((v) => (v ? v.replace(/\/+$/, '') : null))
    .refine((v) => !v || /^https?:\/\/[^\s/]+(\/\S*)?$/i.test(v), 'URL inválida (ex.: https://s3.sa-east-1.amazonaws.com).'),
  region: z.string().trim().min(1, 'Informe a região.').max(50).regex(/^[a-z0-9-]+$/, 'Região inválida (ex.: sa-east-1).'),
  bucket: z.string().trim().min(3, 'Informe o bucket.').max(63).regex(/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/, 'Nome de bucket inválido.'),
  accessKeyId: z.string().trim().min(3, 'Informe o Access Key ID.').max(128),
  secretAccessKey: z.string().trim().max(256).optional().nullable(),
  forcePathStyle: z.boolean().default(false),
  /** Copia em segundo plano os arquivos do MinIO da instalação para o novo bucket. */
  copyExisting: z.boolean().default(true),
});
export type StorageS3SettingsInput = z.infer<typeof storageS3SettingsSchema>;
/** Login com Google (Super Admin › Integrações). Client Secret em branco mantém o atual. */
export const googleLoginSettingsSchema = z.object({
  enabled: z.boolean(),
  clientId: z
    .string()
    .trim()
    .max(300)
    .regex(/^[\w.-]+\.apps\.googleusercontent\.com$/, 'O Client ID termina em .apps.googleusercontent.com.'),
  clientSecret: z.string().trim().max(300).optional().nullable(),
});
/** Google Maps das evidências de assinatura (Super Admin › Integrações). Chave em branco mantém a atual. */
export const googleMapsSettingsSchema = z
  .object({
    enabled: z.boolean(),
    apiKey: z.string().trim().max(200).optional().nullable(),
    geocoding: z.boolean().default(true),
    staticMaps: z.boolean().default(true),
  })
  .refine((v) => !v.enabled || v.geocoding || v.staticMaps, { path: ['geocoding'], message: 'Ligue ao menos um recurso.' });
export const asaasPlatformSchema = z.object({
  environment: z.enum(['SANDBOX', 'PRODUCTION']),
  apiKey: z.string().trim().min(10, 'Informe a chave de API.').max(300).optional().or(z.literal('')),
  webhookToken: z
    .string()
    .trim()
    .min(32, 'Mínimo 32 caracteres.')
    .max(255)
    .refine((v) => !/\s/.test(v), 'Sem espaços.')
    .optional()
    .nullable()
    .or(z.literal('').transform(() => null)),
});
export const runJobSchema = z.object({}).passthrough();
export const economicImportSchema = z.object({}).passthrough();
export const customPriceSchema = z.object({ customPrice: money.optional().nullable() });
