// Tipos das caixas de entrada (Super Admin › Atendimento › Caixas de entrada, /superadmin/support/inboxes).
import type { SupportInboxSummary } from '../types';

export type FieldMode = 'off' | 'optional' | 'required';
export type ReplyTime = 'in_a_few_minutes' | 'in_a_few_hours' | 'in_a_day';

/** Ajustes do widget, como os do Chatwoot (o servidor completa com os padrões). */
export interface InboxSettings {
  color: string;
  position: 'left' | 'right';
  launcher: 'standard' | 'expanded_bubble';
  launcherTitle: string;
  welcomeTitle: string;
  welcomeTagline: string;
  greetingEnabled: boolean;
  greetingMessage: string;
  replyTime: ReplyTime;
  preChat: { enabled: boolean; message: string; name: FieldMode; email: FieldMode; phone: FieldMode };
  csat: boolean;
  attachments: boolean;
  endConversation: boolean;
  hours: { enabled: boolean; timezone: string; days: Partial<Record<'0' | '1' | '2' | '3' | '4' | '5' | '6', [string, string]>> };
  awayMessage: string;
  linkOrvyaUsers: boolean;
}

export interface InboxDetail extends SupportInboxSummary {
  websiteToken?: string;
  hmacSecret?: string | null;
  hmacMandatory?: boolean;
  allowedDomains?: string[];
  allowMobileWebview?: boolean;
  settings?: InboxSettings;
  script?: string;
}

export const REPLY_TIMES: { value: ReplyTime; label: string }[] = [
  { value: 'in_a_few_minutes', label: 'Normalmente responde em alguns minutos' },
  { value: 'in_a_few_hours', label: 'Normalmente responde em algumas horas' },
  { value: 'in_a_day', label: 'Normalmente responde em um dia' },
];

export const FIELD_MODES: { value: FieldMode; label: string }[] = [
  { value: 'off', label: 'Não pedir' },
  { value: 'optional', label: 'Opcional' },
  { value: 'required', label: 'Obrigatório' },
];

export const WEEK_DAYS: { key: '0' | '1' | '2' | '3' | '4' | '5' | '6'; label: string }[] = [
  { key: '1', label: 'Segunda' },
  { key: '2', label: 'Terça' },
  { key: '3', label: 'Quarta' },
  { key: '4', label: 'Quinta' },
  { key: '5', label: 'Sexta' },
  { key: '6', label: 'Sábado' },
  { key: '0', label: 'Domingo' },
];
