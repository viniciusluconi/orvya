import { z } from 'zod';
import { ACCESS_PROFILES, UFS } from '../enums';
import { cpfCnpj, email, optStr } from './common';
import { userGenderSchema } from './auth';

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
export type AddressInput = z.infer<typeof addressSchema>;

export const officeSchema = z.object({
  name: z.string({ error: 'Obrigatório' }).trim().min(2, 'Obrigatório'),
  document: cpfCnpj,
  oabNumber: optStr,
  ccm: optStr,
  email: z.string().trim().toLowerCase().email('E-mail inválido.').optional().nullable().or(z.literal('').transform(() => null)),
  phone: optStr,
  website: optStr,
  address: addressSchema.nullable().optional(),
  practiceAreas: z.array(z.string().trim().min(1)).max(30).default([]),
});
export type OfficeInput = z.infer<typeof officeSchema>;

export const taxRuleSchema = z.object({
  name: z.string().trim().min(1, 'Obrigatório'),
  pct: z.coerce.number({ error: 'Obrigatório' }).min(0, 'Valor inválido').max(100, 'Valor inválido'),
  minRetention: z.coerce.number({ error: 'Obrigatório' }).min(0, 'Valor inválido'),
});

export const billingSettingsSchema = z.object({
  nextInvoiceNumber: z.coerce.number({ error: 'Obrigatório' }).int('Número inválido').min(1, 'Número inválido'),
  serviceType: optStr,
  notes: z.string().trim().max(2000, 'Máximo de 2000 caracteres').optional().nullable().transform((v) => (v ? v : null)),
  taxes: z.array(taxRuleSchema).max(10).default([]),
  simplesNacional: z.boolean().default(false),
});
export type BillingSettingsInput = z.infer<typeof billingSettingsSchema>;

export const memberFlagsSchema = z.object({
  isAdmin: z.boolean().default(false),
  canAccessFinancial: z.boolean().default(false),
  canAccessHonoraries: z.boolean().default(false),
});

export const inviteMemberSchema = memberFlagsSchema
  .extend({
    name: z.string({ error: 'Obrigatório' }).trim().min(2, 'Informe o nome.'),
    email,
    profile: z.enum(ACCESS_PROFILES, { error: 'Selecione o perfil de acesso' }),
  })
  .refine((v) => !(v.profile === 'COLLABORATOR' && v.isAdmin), { path: ['isAdmin'], message: 'O perfil Colaborador não pode ser administrador.' });
export type InviteMemberInput = z.infer<typeof inviteMemberSchema>;

export const updateMemberSchema = z.object({
  profile: z.enum(ACCESS_PROFILES).optional(),
  isAdmin: z.boolean().optional(),
  canAccessFinancial: z.boolean().optional(),
  canAccessHonoraries: z.boolean().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
});
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

export const membersQuery = z.object({
  q: z.string().optional(),
  activeOnly: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => v === true || v === 'true' || v === '1'),
});

export const portalClientSchema = z.object({
  contactId: z.string({ error: 'Obrigatório' }).min(1, 'Obrigatório'),
  email,
});
export type PortalClientInput = z.infer<typeof portalClientSchema>;

export const teamSchema = z.object({
  name: z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(80, 'Máximo de 80 caracteres'),
  memberIds: z.array(z.string().min(1)).min(1, 'Adicione pelo menos uma pessoa'),
});
export type TeamInput = z.infer<typeof teamSchema>;

export const certificateSchema = z.object({
  label: z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(100),
  password: z.string({ error: 'Obrigatório' }).min(1, 'Obrigatório'),
  oabUf: z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v ? v.toUpperCase() : null))
    .refine((v) => !v || (UFS as readonly string[]).includes(v), 'UF inválida'),
  oabNumber: optStr,
});
export type CertificateInput = z.infer<typeof certificateSchema>;

export const maintenanceConfirmSchema = z.object({
  confirm: z.string({ error: 'Digite o nome do escritório para confirmar' }).trim().min(1, 'Digite o nome do escritório para confirmar'),
});

// ---------------- Meu perfil ----------------
export const profileSchema = z.object({
  gender: userGenderSchema.nullable().optional(),
  name: z.string({ error: 'Obrigatório' }).trim().min(2, 'Informe seu nome.').max(120),
  nickname: z.string().trim().max(60, 'Máximo de 60 caracteres').optional().nullable().transform((v) => (v ? v : null)),
});
export type ProfileInput = z.infer<typeof profileSchema>;

export const NOTIFICATION_CHANNEL_OPTIONS = ['EMAIL_AND_ALERTS', 'ALERTS_ONLY', 'NONE'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNEL_OPTIONS)[number];

export const preferencesSchema = z.object({
  timezone: z
    .string()
    .min(3)
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat('pt-BR', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'Fuso horário inválido')
    .optional(),
  notificationPrefs: z.record(z.string(), z.unknown()).optional(),
  widgetsConfig: z.record(z.string(), z.boolean()).optional(),
});
export type PreferencesInput = z.infer<typeof preferencesSchema>;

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
