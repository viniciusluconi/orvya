import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { toCursorPage, usePagedQuery, type CursorPage } from '@/lib/usePagedQuery';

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
  /** `UNKNOWN`: o registro de envio já saiu pela retenção; a aba mostra "Sem situação". */
  status: 'QUEUED' | 'SENDING' | 'SENT' | 'FAILED' | 'CANCELED' | 'BOUNCED' | 'OPENED' | 'UNKNOWN';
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
  /** Processos do contato que a pessoa vê; `matters` traz só os 50 atualizados por último. */
  mattersTotal?: number;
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
  return usePagedQuery({
    queryKey: ['messages', 'list', params],
    queryFn: async (page, signal, offset) =>
      toCursorPage(
        await api.get<ContactMessage[] | CursorPage<ContactMessage>>(
          '/messages',
          { ...params, ...page },
          { signal },
        ),
        offset,
        page.limit,
      ),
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
  BOUNCED: { label: 'Voltou', tone: 'danger' },
  OPENED: { label: 'Conversa aberta', tone: 'success' },
  UNKNOWN: { label: 'Sem situação', tone: 'neutral' },
};

export const CHANNEL_LABEL: Record<MessageChannel, string> = { EMAIL: 'E-mail', WHATSAPP: 'WhatsApp' };

/** Situação da mensagem para a tela; situação desconhecida aparece neutra, sem quebrar a aba. */
export function messageStatus(status: string) {
  return (
    MESSAGE_STATUS[status as ContactMessage['status']] ?? { label: 'Sem situação', tone: 'neutral' as const }
  );
}
