import { z } from 'zod';
import { email } from './common';
import { UFS } from '../enums';
import { oabNumberSchema } from './lawsuit-search';


export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Informe a senha'),
  remember: z.boolean().default(false),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const loginCodeRequestSchema = z.object({ email });
export const loginCodeVerifySchema = z.object({
  token: z.string().min(32).max(128),
  code: z.string().regex(/^\d{6}$/, 'Informe o código de seis dígitos.'),
  remember: z.boolean().default(false),
});
export const loginLinkVerifySchema = z.object({
  token: z.string().min(32).max(128),
  secret: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  remember: z.boolean().default(false),
});
/** Código de acesso enviado por SMS ao celular confirmado (o link por e-mail deixou de ser enviado). */
export type LoginCodeChallenge = { token: string; email: string; channel?: 'SMS'; expiresAt: string; resendAt: string };


/** DDDs em uso no Brasil seguidos do nono dígito (o mesmo padrão de App\Core\Support\Phone no backend). */
export const MOBILE_PHONE_PATTERN = /^(1[1-9]|2[12478]|3[1-578]|4[1-9]|5[1345]|6[1-9]|7[134579]|8[1-9]|9[1-9])9\d{8}$/;
/** Dígitos digitados ou colados, sem o DDI +55 nem o zero de operadora (como a máscara de telefone). */
export const mobilePhoneDigits = (value: string) => {
  const d = (value ?? '').replace(/\D/g, '').replace(/^0+/, '');
  return d.length > 11 && d.startsWith('55') ? d.slice(2) : d;
};
/** Celular com DDD, com ou sem máscara; sai só com os 11 dígitos. Obrigatório no cadastro (SMS+). */
export const mobilePhoneSchema = z
  .string({ error: 'Informe seu celular.' })
  .trim()
  .min(1, 'Informe seu celular.')
  .transform(mobilePhoneDigits)
  .pipe(z.string().regex(MOBILE_PHONE_PATTERN, 'Informe um celular válido com DDD, como (45) 99999-9999.'));

export const forgotPasswordSchema = z.object({ email, channel: z.enum(['EMAIL', 'SMS']).optional() });
export type PasswordResetChannel = 'EMAIL' | 'SMS';
export type PasswordResetChallenge = { token: string; channel: PasswordResetChannel; expiresAt: string; resendAt: string };
export const resetPasswordSchema = z.object({ token: z.string().min(10), password: z.string().min(6, 'A senha deve ter pelo menos 6 caracteres.') });
/** Recuperação pela tela: token do pedido (forgot-password) e código do e-mail ou do SMS. */
export const resetPasswordCodeSchema = z.object({
  token: z.string().min(32).max(128),
  code: z.string().regex(/^\d{6}$/, 'Informe o código de seis dígitos.'),
  password: z.string().min(6, 'A senha deve ter pelo menos 6 caracteres.'),
});
/** Confirmar ou trocar o celular logado; trocar um celular já confirmado pede a senha atual. */
export const phoneCodeSchema = z.object({ phone: mobilePhoneSchema, password: z.string().max(200).optional() });
export const phoneVerifySchema = z.object({ code: z.string().regex(/^\d{6}$/, 'Informe o código de seis dígitos.') });
export type PhoneChallenge = { phone: string; expiresAt: string; resendAt: string };
export const acceptInviteSchema = z.object({
  token: z.string().min(10),
  name: z.string().trim().min(2, 'Informe seu nome.'),
  password: z.string().min(6, 'A senha deve ter pelo menos 6 caracteres.'),
});
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Informe a senha atual'),
    newPassword: z.string().min(6, 'A senha deve ter pelo menos 6 caracteres.'),
    confirm: z.string(),
  })
  .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'As senhas não conferem.' });
export const switchTenantSchema = z.object({ tenantId: z.string().min(1) });
export const SIGNUP_SOURCE_LABELS = {
  GOOGLE: 'Pesquisa no Google',
  INSTAGRAM: 'Instagram',
  FACEBOOK: 'Facebook',
  YOUTUBE: 'YouTube',
  LINKEDIN: 'LinkedIn',
  REFERRAL: 'Indicação de amigos ou colegas',
  WHATSAPP: 'WhatsApp',
  ADS: 'Anúncios na internet',
  EVENTS: 'Eventos jurídicos',
  OTHER: 'Outros',
} as const;
export type SignupSource = keyof typeof SIGNUP_SOURCE_LABELS;
export const signupAttributionSchema = z.object({
  sources: z.array(z.enum(Object.keys(SIGNUP_SOURCE_LABELS) as [SignupSource, ...SignupSource[]]))
    .min(1, 'Selecione ao menos uma opção.').max(10)
    .transform((sources) => [...new Set(sources)]),
  other: z.string().trim().max(300, 'Use até 300 caracteres.').default(''),
}).refine((v) => !v.sources.includes('OTHER') || v.other.length >= 2, { path: ['other'], message: 'Conte como conheceu o Orvya.' });
export const signupDetailsSchema = z.object({
  officeName: z.string().trim().max(120).optional(),
  name: z.string().trim().min(2, 'Informe seu nome.').max(120),
  email,
  phone: mobilePhoneSchema,
  password: z.string().min(6, 'A senha deve ter pelo menos 6 caracteres.').max(200),
});
export const signupSchema = signupDetailsSchema.extend({ attribution: signupAttributionSchema.optional() });
export type SignupInput = z.infer<typeof signupSchema>;
export const signupChallengeSchema = z.object({ token: z.string().min(32).max(128) });
export const signupVerifySchema = signupChallengeSchema.extend({ code: z.string().regex(/^\d{6}$/, 'Informe o código de seis dígitos.') });
export const signupResendSchema = signupChallengeSchema.extend({ email: email.optional(), phone: mobilePhoneSchema.optional() });
export const welcomeOabSchema = z.object({
  oabNumber: oabNumberSchema,
  oabUf: z.enum(UFS, { error: 'Selecione o estado.' }),
});

/** Login com Google: início dos fluxos públicos (`GET /auth/google/start`). */
export const googleStartSchema = z.object({
  purpose: z.enum(['LOGIN', 'SIGNUP', 'INVITE']).default('LOGIN'),
  next: z.string().max(512).optional(),
  remember: z.string().max(5).optional(),
  invite: z.string().max(200).optional(),
});
/** Conectar/desconectar a conta Google em Meu perfil exige a senha atual. */
export const googlePasswordSchema = z.object({ password: z.string().min(1, 'Informe sua senha atual.').max(200) });
/** Popup/One Tap do Google Identity Services: estado vinculado ao navegador e credencial assinada. */
export const googleIdentityStartSchema = z.object({
  next: z.string().max(512).optional(),
  remember: z.boolean().default(false),
});
export const googleIdentityCredentialSchema = z.object({ credential: z.string().min(1).max(16384) });
export const googleSignupDetailsSchema = z.object({
  officeName: z.string().trim().max(120).optional(),
  name: z.string().trim().min(2, 'Informe seu nome.').max(120),
  phone: mobilePhoneSchema,
});

export const googleSignupSchema = googleSignupDetailsSchema.extend({ attribution: signupAttributionSchema.optional() });
