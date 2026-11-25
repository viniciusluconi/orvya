import { z } from 'zod';
import { isValidCnpj, isValidCpf, onlyDigits } from '../validators';
import { optIsoDate, optStr } from './common';

// Schemas Zod do módulo "contacts" (especificação, doc 01 §3.7).

export const CONTACT_PHONE_TYPES = ['MOBILE_BUSINESS', 'PHONE_BUSINESS', 'FAX', 'MOBILE_PERSONAL', 'PHONE_PERSONAL', 'WHATSAPP', 'OTHER'] as const;
export const CONTACT_PHONE_TYPE_LABEL: Record<(typeof CONTACT_PHONE_TYPES)[number], string> = {
  MOBILE_BUSINESS: 'Celular comercial',
  PHONE_BUSINESS: 'Telefone comercial',
  FAX: 'Fax',
  MOBILE_PERSONAL: 'Celular pessoal',
  PHONE_PERSONAL: 'Telefone pessoal',
  WHATSAPP: 'WhatsApp',
  OTHER: 'Outro',
};
export const CONTACT_EMAIL_TYPES = ['BUSINESS', 'PERSONAL'] as const;
export const CONTACT_EMAIL_TYPE_LABEL: Record<(typeof CONTACT_EMAIL_TYPES)[number], string> = { BUSINESS: 'Comercial', PERSONAL: 'Pessoal' };
export const CONTACT_ADDRESS_TYPE_LABEL = CONTACT_EMAIL_TYPE_LABEL;

export const CONTACT_TREATMENTS = ['SR', 'SRA', 'DR', 'DRA', 'EXMO', 'EXMA', 'MM'] as const;
export const CONTACT_TREATMENT_LABEL: Record<(typeof CONTACT_TREATMENTS)[number], string> = {
  SR: 'Sr.',
  SRA: 'Sra.',
  DR: 'Dr.',
  DRA: 'Dra.',
  EXMO: 'Exmo.',
  EXMA: 'Exma.',
  MM: 'MM.',
};
export const MARITAL_STATUSES = ['SINGLE', 'MARRIED', 'STABLE_UNION', 'DIVORCED', 'SEPARATED', 'WIDOWED'] as const;
export const MARITAL_STATUS_LABEL: Record<(typeof MARITAL_STATUSES)[number], string> = {
  SINGLE: 'Solteiro(a)',
  MARRIED: 'Casado(a)',
  STABLE_UNION: 'União estável',
  DIVORCED: 'Divorciado(a)',
  SEPARATED: 'Separado(a)',
  WIDOWED: 'Viúvo(a)',
};
export const CONTACT_NOTIFICATION_TYPES = ['MOVEMENTS', 'HEARINGS', 'BILLS'] as const;
export const CONTACT_NOTIFICATION_TYPE_LABEL: Record<(typeof CONTACT_NOTIFICATION_TYPES)[number], string> = {
  MOVEMENTS: 'Andamentos dos processos',
  HEARINGS: 'Audiências agendadas',
  BILLS: 'Faturas emitidas',
};

export const contactPhoneSchema = z.object({
  type: z.string().default('MOBILE_BUSINESS'),
  number: z.string().trim().min(1, 'Obrigatório'),
  operator: optStr,
});
export const contactEmailSchema = z.object({
  type: z.string().default('BUSINESS'),
  address: z.string().trim().toLowerCase().min(1, 'Obrigatório').email('E-mail inválido.'),
});
export const contactWebsiteSchema = z.object({ url: z.string().trim().min(1, 'Obrigatório') });
export const contactAddressSchema = z.object({
  type: z.string().default('BUSINESS'),
  zipCode: z.string().trim().min(1, 'Obrigatório'),
  street: z.string().trim().min(1, 'Obrigatório'),
  number: z.string().trim().min(1, 'Obrigatório'),
  district: z.string().trim().min(1, 'Obrigatório'),
  complement: optStr,
  city: z.string().trim().min(1, 'Obrigatório'),
  state: z.string().trim().min(1, 'Obrigatório'),
  country: z.string().trim().min(1, 'Obrigatório'),
});

const optDigits = z.string().optional().nullable().transform((v) => (v ? onlyDigits(v) || null : null));
const sub = <T extends z.ZodRawShape>(shape: T) => z.object(shape).partial().optional().nullable();

/** Documentação do contato (PF/PJ). `cpf`/`cnpj` são usados também pela integração Asaas (doc 06 A2). */
export const contactDocumentsSchema = z
  .object({
    cpf: optDigits.refine((v) => !v || isValidCpf(v), 'CPF inválido.'),
    cnpj: optDigits.refine((v) => !v || isValidCnpj(v), 'CNPJ inválido.'),
    rg: sub({ number: optStr, issuedAt: optIsoDate, issuer: optStr }),
    ctps: sub({ number: optStr, series: optStr, issuedAt: optIsoDate, uf: optStr }),
    pis: optStr,
    voter: sub({ number: optStr, zone: optStr, section: optStr }),
    cnh: sub({ number: optStr, category: optStr, expiresAt: optIsoDate }),
    passport: sub({ number: optStr, type: optStr, issuer: optStr, authority: optStr, expiresAt: optIsoDate }),
    reservist: sub({ number: optStr, kind: optStr, category: optStr }),
    /** Inscrição estadual da pessoa jurídica (variável ${IE_pessoa} dos modelos). */
    stateRegistration: optStr,
  })
  .partial()
  .default({});

export const bankAccountSchema = z
  .object({
    type: z.enum(['CHECKING', 'SAVINGS']).optional().nullable(),
    bank: optStr,
    agency: optStr,
    account: optStr,
    pix: optStr,
  })
  .partial();

export const contactSchema = z
  .object({
    kind: z.enum(['PERSON', 'COMPANY']).default('PERSON'),
    isClient: z.boolean().default(false),
    name: z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(200, 'Máximo de 200 caracteres'),
    nickname: optStr,
    code: optStr,
    origin: optStr,
    treatment: optStr,
    birthDate: optIsoDate,
    deathDate: optIsoDate,
    isDeceased: z.boolean().default(false),
    gender: optStr,
    maritalStatus: optStr,
    profession: optStr,
    company: optStr,
    economicActivity: optStr,
    fatherName: optStr,
    motherName: optStr,
    birthplaceCity: optStr,
    birthplaceCountry: optStr,
    nationality: optStr,
    contactPerson: optStr,
    contactRole: optStr,
    simplesNacional: z.boolean().default(false),
    /** O cliente pediu para não usar IA nos dados dele (análise com IA); ausente, fica como está. */
    aiOptOut: z.boolean().optional(),
    comments: z.string().max(5000, 'Máximo de 5000 caracteres').optional().nullable().transform((v) => (v ? v : null)),
    phones: z.array(contactPhoneSchema).max(20).default([]),
    emails: z.array(contactEmailSchema).max(20).default([]),
    websites: z.array(contactWebsiteSchema).max(10).default([]),
    addresses: z.array(contactAddressSchema).max(10).default([]),
    documents: contactDocumentsSchema,
    bankAccount: bankAccountSchema.nullable().optional(),
  })
  .transform((v) => ({ ...v, deathDate: v.isDeceased ? v.deathDate : null }));
export type ContactInput = z.infer<typeof contactSchema>;
export type ContactFormValues = z.input<typeof contactSchema>;

export const contactBatchSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(100),
  action: z.enum(['DELETE', 'SET_CLIENT', 'SET_CONTACT']),
});
export type ContactBatchInput = z.infer<typeof contactBatchSchema>;

const boolish = z
  .union([z.boolean(), z.string()])
  .optional()
  .transform((v) => (v === undefined || v === '' || v === 'all' ? undefined : v === true || v === 'true' || v === '1'));
const strArray = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((v) => (v === undefined ? [] : (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean)));

export const contactsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(25),
  cursor: z.string().optional(),
  q: z.string().optional(),
  search: z.string().optional(),
  letter: z
    .string()
    .optional()
    .transform((v) => (v && /^[a-zA-Z]$/.test(v) ? v.toUpperCase() : undefined)),
  isClient: boolish,
  notifications: z.enum(['ALL', 'WITH', 'WITHOUT']).optional(),
  notificationType: z.string().optional(),
  ids: strArray,
});
export type ContactsQuery = z.infer<typeof contactsQuery>;

export const contactMergeSchema = z.object({
  keepId: z.string().min(1, 'Obrigatório'),
  mergeIds: z.array(z.string().min(1)).min(1, 'Selecione ao menos 2 contatos'),
  fieldChoices: z.record(z.string(), z.string()).default({}),
});
export type ContactMergeInput = z.infer<typeof contactMergeSchema>;

export const contactNotificationSchema = z.object({
  type: z.enum(CONTACT_NOTIFICATION_TYPES, { error: 'Selecione o tipo' }),
  email: z.string().trim().toLowerCase().email('E-mail inválido.'),
});
export type ContactNotificationInput = z.infer<typeof contactNotificationSchema>;

/** Campos escalares escolhíveis na mesclagem (os repetíveis são unidos). */
export const CONTACT_MERGE_FIELDS: { key: string; label: string }[] = [
  { key: 'name', label: 'Nome' },
  { key: 'nickname', label: 'Apelido' },
  { key: 'kind', label: 'Tipo de pessoa' },
  { key: 'isClient', label: 'Perfil' },
  { key: 'birthDate', label: 'Nascimento' },
  { key: 'maritalStatus', label: 'Estado civil' },
  { key: 'profession', label: 'Profissão' },
  { key: 'company', label: 'Empresa' },
  { key: 'origin', label: 'Origem' },
  { key: 'code', label: 'Código' },
  { key: 'documents', label: 'Documentação' },
  { key: 'bankAccount', label: 'Conta bancária' },
  { key: 'comments', label: 'Comentários' },
];
