import { z } from 'zod';

export const NOTICE_ICONS = {
  'info-circle': 'Informação', bell: 'Notificação', 'exclamation-triangle': 'Atenção', 'exclamation-circle': 'Erro',
  'check-circle': 'Confirmação', bullhorn: 'Comunicado', clock: 'Prazo', 'calendar-check': 'Evento',
  wrench: 'Manutenção', 'rocket-launch': 'Novidade', star: 'Destaque', lightbulb: 'Dica',
  'question-circle': 'Ajuda', 'life-ring': 'Suporte', envelope: 'E-mail', 'shield-check': 'Segurança',
} as const;

export const NOTICE_DEFAULTS = {
  text: '', fontSize: 14, textColor: '#ffffff', backgroundColor: '#2563eb',
  icon: 'info-circle', dismissible: true, hasButton: false, buttonText: '', buttonUrl: '', enabled: true,
} as const;

const color = z.string().regex(/^#[\da-f]{6}$/i, 'Informe uma cor hexadecimal válida.');
export const noticeInputSchema = z.object({
  text: z.string().trim().min(1, 'Informe o texto do aviso.').max(300),
  fontSize: z.number().int().min(12).max(18),
  textColor: color,
  backgroundColor: color,
  icon: z.enum(Object.keys(NOTICE_ICONS) as [keyof typeof NOTICE_ICONS, ...(keyof typeof NOTICE_ICONS)[]]).nullable(),
  expiresAt: z.string().datetime({ offset: true, message: 'Informe uma data e hora válidas.' }),
  dismissible: z.boolean(),
  hasButton: z.boolean(),
  buttonText: z.string().trim().max(40).default(''),
  buttonUrl: z.string().trim().max(2048).default(''),
  enabled: z.boolean(),
}).superRefine((value, ctx) => {
  if (!value.hasButton) return;
  if (!value.buttonText) ctx.addIssue({ code: 'custom', path: ['buttonText'], message: 'Informe o texto do botão.' });
  if (!z.string().url().regex(/^https?:\/\//i).safeParse(value.buttonUrl).success) {
    ctx.addIssue({ code: 'custom', path: ['buttonUrl'], message: 'Informe uma URL com http:// ou https://.' });
  }
});

export type NoticeInput = z.infer<typeof noticeInputSchema>;
export type PlatformNotice = NoticeInput & { id: string; createdAt: string; updatedAt: string };
