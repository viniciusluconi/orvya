import { z } from 'zod';
import { email } from './common';
import { UFS } from '../enums';
import { oabNumberSchema } from './lawsuit-search';

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Informe a senha'),
  remember: z.boolean().default(false),
});

/** DDDs em uso no Brasil seguidos do nono dígito (o mesmo padrão de App\Core\Support\Phone no backend). */
export const MOBILE_PHONE_PATTERN =
  /^(1[1-9]|2[12478]|3[1-578]|4[1-9]|5[1345]|6[1-9]|7[134579]|8[1-9]|9[1-9])9\d{8}$/;
/** Dígitos digitados ou colados, sem o DDI +55 nem o zero de operadora (como a máscara de telefone). */
export const mobilePhoneDigits = (value: string) => {
  const d = (value ?? '').replace(/\D/g, '').replace(/^0+/, '');
  return d.length > 11 && d.startsWith('55') ? d.slice(2) : d;
};
/**
 * Celular com DDD, com ou sem máscara; sai só com os 11 dígitos.
 * Opcional no cadastro desde 12/2026: quem digita tem o formato validado, quem deixa em branco omite a chave do
 * payload. Obrigatório onde o número é o próprio assunto do formulário (perfil, lembrete do celular).
 */
export const mobilePhoneSchema = z
  .string({ error: 'Informe seu celular.' })
  .trim()
  .min(1, 'Informe seu celular.')
  .transform(mobilePhoneDigits)
  .pipe(z.string().regex(MOBILE_PHONE_PATTERN, 'Informe um celular válido com DDD, como (45) 99999-9999.'));

export type PasswordResetChallenge = { token: string; expiresAt: string; resendAt: string };
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Informe a senha atual'),
    newPassword: z.string().min(6, 'A senha deve ter pelo menos 6 caracteres.'),
    confirm: z.string(),
  })
  .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'As senhas não conferem.' });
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
/**
 * "Qual é o tamanho da sua carteira de processos?", no cadastro (desde 29/11/2026): a faixa ajuda a entender o escritório e
 * aparece no Super Admin. As faixas acompanham os limites de processos monitorados dos planos.
 */
export const SIGNUP_PROCESS_VOLUME_LABELS = {
  UP_TO_50: 'Até 50 processos',
  FROM_51_TO_150: 'De 51 a 150 processos',
  FROM_151_TO_400: 'De 151 a 400 processos',
  FROM_401_TO_1500: 'De 401 a 1.500 processos',
  OVER_1500: 'Mais de 1.500 processos',
  ADVISORY: 'Só faço consultoria, sem processos',
  STUDENT: 'Ainda estou na faculdade de Direito',
  OUTSIDE_LAW: 'Não trabalho com Direito',
} as const;
export type SignupProcessVolume = keyof typeof SIGNUP_PROCESS_VOLUME_LABELS;
/** Objetivo escolhido na configuração inicial (`/boas-vindas`, `PUT /me/signup-goal`): decide o atalho do fim. */
export const SIGNUP_GOAL_LABELS = {
  PUBLICATIONS: 'Receber as publicações',
  MATTERS: 'Controlar processos e prazos',
  FINANCIAL: 'Organizar o financeiro',
  TASKS: 'Coordenar as tarefas da equipe',
} as const;
export type SignupGoal = keyof typeof SIGNUP_GOAL_LABELS;
export const welcomeOabSchema = z.object({
  oabNumber: oabNumberSchema,
  oabUf: z.enum(UFS, { error: 'Selecione o estado.' }),
});
