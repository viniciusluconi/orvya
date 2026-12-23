import type { BadgeTone } from '@/components/Badge';

export type MessageChannel = 'EMAIL' | 'WHATSAPP';

/** Modelo com assunto e texto (`TEMPLATE`) ou resposta rápida, só o texto (`QUICK`). */
export interface MessageTemplate {
  id: string;
  kind: 'TEMPLATE' | 'QUICK';
  name: string;
  subject: string | null;
  body: string;
}

/** Item de GET /messages. */
export interface ContactMessage {
  id: string;
  channel: MessageChannel;
  toAddress: string;
  subject: string | null;
  body: string;
  createdAt: string;
  status: string;
  sentBy: { id: string; name: string | null };
  contact: { id: string; name: string | null };
  matter: { id: string; title: string } | null;
}

/** Para quem dá para enviar: endereços do cadastro e processos do contato que a pessoa vê. */
export interface MessageContext {
  contact: { id: string; name: string };
  /** O cliente pediu para não receber e-mails. */
  optOutAt: string | null;
  emails: { address: string; blocked: 'OPT_OUT' | 'SUPPRESSED' | null }[];
  /** Só os números que o WhatsApp aceita. */
  phones: { number: string; type: string | null }[];
  matters: { id: string; title: string; cnjNumber: string | null }[];
}

export const CHANNEL_LABEL: Record<MessageChannel, string> = { EMAIL: 'E-mail', WHATSAPP: 'WhatsApp' };

export const MAX_SUBJECT = 200;
/** O texto do WhatsApp vai no endereço da conversa: longo demais, o aplicativo corta. */
export const MAX_BODY: Record<MessageChannel, number> = { EMAIL: 5000, WHATSAPP: 2000 };

const UNKNOWN = { label: 'Sem situação', tone: 'neutral' } as const;

const STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  QUEUED: { label: 'Na fila', tone: 'info' },
  SENDING: { label: 'Enviando', tone: 'info' },
  SENT: { label: 'Enviado', tone: 'success' },
  FAILED: { label: 'Falhou', tone: 'danger' },
  CANCELED: { label: 'Não enviado', tone: 'neutral' },
  BOUNCED: { label: 'Voltou', tone: 'danger' },
  // WhatsApp: o Orvya abre a conversa; quem envia é a pessoa.
  OPENED: { label: 'Conversa aberta', tone: 'success' },
};

export const messageStatus = (status: string) => STATUS[status] ?? UNKNOWN;
