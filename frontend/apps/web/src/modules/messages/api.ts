import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

export type MessageChannel = 'EMAIL' | 'WHATSAPP';
export type MessageTemplateKind = 'TEMPLATE' | 'QUICK';

export interface MessageTemplate {
  id: string;
  kind: MessageTemplateKind;
  name: string;
  subject: string | null;
  body: string;
}

export interface ContactMessage {
  id: string;
  channel: MessageChannel;
  toAddress: string;
  subject: string | null;
  body: string;
  createdAt: string;
  /** E-mail: situação do envio. WhatsApp: OPENED (conversa aberta pelo Orvya). */
  status: 'QUEUED' | 'SENDING' | 'SENT' | 'FAILED' | 'CANCELED' | 'OPENED';
  sentAt: string | null;
  sentBy: { id: string; name: string | null };
  contact: { id: string; name: string | null };
  matter: { id: string; title: string } | null;
}

export interface MessageContext {
  contact: { id: string; name: string };
  optOutAt: string | null;
  emails: { address: string; blocked: 'OPT_OUT' | 'SUPPRESSED' | null }[];
  phones: { number: string; type: string | null }[];
  matters: { id: string; title: string; cnjNumber: string | null }[];
}

export const messageTemplatesKey = ['messages', 'templates'] as const;

export function useMessageTemplates() {
  return useQuery({
    queryKey: messageTemplatesKey,
    queryFn: ({ signal }) => api.get<MessageTemplate[]>('/message-templates', undefined, { signal }),
    staleTime: 60_000,
  });
}

export function useMessages(params: { contactId?: string; matterId?: string }) {
  return useQuery({
    queryKey: ['messages', 'list', params],
    queryFn: ({ signal }) => api.get<ContactMessage[]>('/messages', params, { signal }),
  });
}

export function useMessageContext(contactId: string | null, matterId?: string) {
  return useQuery({
    queryKey: ['messages', 'context', contactId, matterId ?? null],
    queryFn: ({ signal }) =>
      api.get<MessageContext>('/messages/context', { contactId: contactId!, matterId }, { signal }),
    enabled: !!contactId,
  });
}

export const MESSAGE_STATUS: Record<
  ContactMessage['status'],
  { label: string; tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral' }
> = {
  QUEUED: { label: 'Na fila', tone: 'info' },
  SENDING: { label: 'Enviando', tone: 'info' },
  SENT: { label: 'Enviado', tone: 'success' },
  FAILED: { label: 'Falhou', tone: 'danger' },
  CANCELED: { label: 'Não enviado', tone: 'neutral' },
  OPENED: { label: 'Conversa aberta', tone: 'success' },
};

export const CHANNEL_LABEL: Record<MessageChannel, string> = { EMAIL: 'E-mail', WHATSAPP: 'WhatsApp' };
