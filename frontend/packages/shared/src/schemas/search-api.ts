import { z } from 'zod';
import { isValidCnj, isValidCpf, onlyDigits } from '../validators';

export const searchApiSourceSchema = z.enum(['JUSBR', 'DJEN', 'CNJ_DAILY_LIST']);
const cpfField = z
  .string()
  .trim()
  .transform(onlyDigits)
  .refine((v) => !v || isValidCpf(v), 'CPF inválido.')
  .optional();
const totpField = z
  .string()
  .trim()
  .max(500)
  .transform((v) => v.replace(/[\s-]/g, '').toUpperCase())
  .refine((v) => !v || /^[A-Z2-7]{16,128}=*$/.test(v), 'Chave TOTP inválida.')
  .optional();

export const searchApiSourceUpdateSchema = z
  .object({
    enabled: z.boolean().optional(),
    authMethod: z.enum(['PASSWORD', 'CERTIFICATE']).optional(),
    cpf: cpfField,
    password: z.string().max(200).optional(),
    totpSecret: totpField,
    certificate: z.string().max(1400000).optional(),
    certificatePassword: z.string().max(200).optional(),
    /** Conexão 2 do JUS.BR: as mesmas opções de entrada da 1, numa conta de outro titular. */
    authMethod2: z.enum(['PASSWORD', 'CERTIFICATE']).optional(),
    cpf2: cpfField,
    password2: z.string().max(200).optional(),
    totpSecret2: totpField,
    certificate2: z.string().max(1400000).optional(),
    certificatePassword2: z.string().max(200).optional(),
    /** Remove a conexão 2 (as consultas voltam a usar só a 1). */
    removeAccount2: z.boolean().optional(),
    dailyQuotaOffice: z.coerce.number().int().min(0).max(100000).optional(),
    dailyQuotaGlobal: z.coerce.number().int().min(0).max(1000000).optional(),
    weeklyOabRerun: z.enum(['ON', 'OFF']).optional(),
    pace: z.enum(['FIXED', 'ADAPTIVE']).optional(),
    sessionLanes: z.coerce.number().int().min(1).max(4).optional(),
    extraHosts: z
      .array(
        z
          .string()
          .trim()
          .toLowerCase()
          .max(253)
          .regex(/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/),
      )
      .max(20)
      .optional(),
  })
  .strict();
export type SearchApiSource = z.infer<typeof searchApiSourceSchema>;
export type SearchApiSourceUpdate = z.infer<typeof searchApiSourceUpdateSchema>;

/** Período das estatísticas do painel (o mesmo `Schemas::period` do backend e o `STATS_PERIODS` do engine). */
export const searchApiPeriodSchema = z.enum(['24h', '7d', '30d', 'all']).default('7d');
/** Consulta paginada do painel (`Schemas::query` do backend). */
export const searchApiQuerySchema = z.object({
  period: searchApiPeriodSchema,
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});

const optionalInteger = (min: number, max: number) =>
  z.preprocess(
    (v) => (v === '' || v === null ? undefined : v),
    z.coerce.number().int().min(min).max(max).optional(),
  );
const optionalUsd = z.preprocess(
  (v) => (v === '' || v === null ? undefined : v),
  z.coerce.number().min(0).max(10000).optional(),
);
export const searchApiCourtUpdateSchema = z
  .object({
    enabled: z.boolean().optional(),
    captchaAuto: z.boolean().optional(),
    captchaTermsAccepted: z.boolean().optional(),
    captchaDailyBudgetUsd: z.preprocess(
      (v) => (v === '' ? null : v),
      z.coerce.number().min(0).max(1000).nullable().optional(),
    ),
    dailyLimit: optionalInteger(0, 100000),
    intervalSeconds: optionalInteger(2, 600),
    concurrency: optionalInteger(1, 4),
    maxMovementPages: optionalInteger(1, 200),
    captchaTokenReuse: z.boolean().optional(),
    appellate: z.boolean().optional(),
    captchaTokenMaxUses: optionalInteger(1, 200),
    /** TRTs: consultar só pelo JUS.BR (sem PJe do regional, sem login e sem CAPTCHA). */
    jusbrOnly: z.boolean().optional(),
    testNumber: z
      .string()
      .trim()
      .max(40)
      .transform(onlyDigits)
      .refine((v) => !v || isValidCnj(v), 'Número CNJ inválido.')
      .optional(),
  })
  .strict();
/** Configuração única dos TRTs (aba "TRTs (PJe-JT)"; integração `PJE_JT` do engine). */
export const searchApiTrtUpdateSchema = z
  .object({
    enabled: z.boolean().optional(),
    useAccount: z.boolean().optional(),
    captchaAuto: z.boolean().optional(),
    captchaTermsAccepted: z.boolean().optional(),
    captchaTokenReuse: z.boolean().optional(),
    captchaTokenMaxUses: optionalInteger(1, 200),
    dailyLimit: optionalInteger(0, 100000),
    intervalSeconds: optionalInteger(2, 600),
    concurrency: optionalInteger(1, 4),
    appellate: z.boolean().optional(),
  })
  .strict();
export const searchApiCaptchaUpdateSchema = z
  .object({
    enabled: z.boolean().optional(),
    dailyBudgetUsd: optionalUsd,
    monthlyBudgetUsd: optionalUsd,
    enrichmentShare: z.preprocess(
      (v) => (v === '' || v === null ? undefined : v),
      z.coerce.number().min(0).max(1).optional(),
    ),
    lowBalanceUsd: optionalUsd,
    apiKey: z
      .string()
      .trim()
      .max(100)
      .refine((v) => !v || /^[A-Za-z0-9]{16,64}$/.test(v), 'Chave em formato inválido.')
      .optional(),
  })
  .strict();
export const searchApiAccountUpdateSchema = z
  .object({
    useAccount: z.boolean(),
    username: z.string().trim().max(60).optional(),
    password: z.string().max(200).optional(),
    totpSecret: z.string().max(500).optional(),
  })
  .strict();

export const searchProvenanceSchema = z.object({
  source: z.string().min(1),
  system: z.string().optional(),
  collectedAt: z.iso.datetime(),
  complete: z.boolean(),
  provisional: z.boolean().optional(),
  enrichment: z
    .array(z.object({ source: z.string(), provisional: z.boolean(), fields: z.array(z.string()) }))
    .optional(),
});
export type SearchProvenance = z.infer<typeof searchProvenanceSchema>;

const cnjAcceptSchema = z.object({
  jtr: z.array(z.string()).optional(),
  segments: z.array(z.string()).optional(),
  origins: z.array(z.string()).optional(),
  excludeOrigins: z.array(z.string()).optional(),
  firstDigit: z.object({ equals: z.string().optional(), not: z.string().optional() }).optional(),
});
const fieldBase = { name: z.string(), label: z.string(), hint: z.string().optional() };
export const searchModalityFieldSchema = z.discriminatedUnion('type', [
  z.object({
    ...fieldBase,
    type: z.literal('cnj'),
    required: z.literal(true),
    accepts: z.array(cnjAcceptSchema).optional(),
    acceptsMessage: z.string().optional(),
  }),
  z.object({
    ...fieldBase,
    type: z.literal('text'),
    required: z.boolean(),
    pattern: z.string(),
    patternMessage: z.string(),
    maxLength: z.number().int(),
    inputMode: z.enum(['numeric', 'text']).optional(),
    placeholder: z.string().optional(),
    uppercase: z.boolean().optional(),
  }),
  z.object({
    ...fieldBase,
    type: z.literal('select'),
    required: z.boolean(),
    options: z.array(z.object({ value: z.string(), label: z.string() })),
    default: z.string().optional(),
  }),
]);
export const searchModalitySchema = z.object({
  id: z.string(),
  version: z.string(),
  group: z.string(),
  groupLabel: z.string(),
  segment: z.enum(['NATIONAL', 'STATE', 'FEDERAL', 'LABOR', 'SUPERIOR']),
  label: z.string(),
  source: z.enum(['COURT', 'JUSBR', 'STF', 'OAB']),
  court: z.string().nullable(),
  grade: z.enum(['G1', 'G2', 'TR', 'SUP']).nullable(),
  systems: z.array(z.string()),
  fields: z.array(searchModalityFieldSchema),
  routes: z.array(cnjAcceptSchema).optional(),
  notices: z.array(z.object({ code: z.string(), text: z.string(), tone: z.enum(['info', 'warning']) })),
  available: z.boolean(),
  availability: z.object({
    state: z.enum(['available', 'degraded', 'unavailable', 'disabled']),
    message: z.string().nullable(),
  }),
});
export const searchCatalogSchema = z.object({
  version: z.string(),
  checkedAt: z.iso.datetime(),
  items: z.array(searchModalitySchema),
});
export type SearchModality = z.infer<typeof searchModalitySchema>;
export type SearchCatalog = z.infer<typeof searchCatalogSchema>;
