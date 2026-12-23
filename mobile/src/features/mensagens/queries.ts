import { useQuery } from '@tanstack/react-query';
import type { RecordRef } from '@/features/comum/context';
import { useMatterOverview } from '@/features/processos/queries';
import { api } from '@/lib/api';
import { useCursorList } from '@/lib/lists';
import type { ContactMessage, MessageContext, MessageTemplate } from './types';

/** Mensagens de um contato ou de um processo. O servidor devolve as 200 mais novas de uma vez, sem páginas. */
export function useMessages(params: { contactId?: string; matterId?: string }) {
  return useCursorList<ContactMessage>({
    queryKey: ['messages', 'list', params],
    fetchPage: async (_cursor, signal) => ({
      items: await api.get<ContactMessage[]>('/messages', params, { signal }),
      nextCursor: null,
    }),
  });
}

export function useMessageContext(contactId: string | null, matterId?: string) {
  return useQuery({
    queryKey: ['messages', 'context', contactId, matterId ?? null],
    queryFn: ({ signal }) =>
      api.get<MessageContext>('/messages/context', { contactId, matterId }, { signal }),
    enabled: !!contactId,
  });
}

export function useMessageTemplates() {
  return useQuery({
    queryKey: ['messages', 'templates'],
    queryFn: ({ signal }) => api.get<MessageTemplate[]>('/message-templates', undefined, { signal }),
    staleTime: 60_000,
  });
}

interface Party {
  contactId: string;
  contactName: string;
  isClient: boolean;
  isMainClient: boolean;
}

/** Partes do processo, uma vez cada, com os clientes primeiro: são os destinatários de quase todas as mensagens. */
function recipientsOf({ matter }: { matter: { parties: Party[] } }): RecordRef[] {
  const names = new Map(
    [...matter.parties]
      .sort(
        (a, b) => Number(b.isMainClient) - Number(a.isMainClient) || Number(b.isClient) - Number(a.isClient),
      )
      .map((party) => [party.contactId, party.contactName]),
  );
  return [...names].map(([id, label]) => ({ id, label }));
}

/** As partes vêm do resumo do processo, que a tela dele já deixou carregado. */
export function useMatterRecipients(matterId: string | undefined) {
  const overview = useMatterOverview(matterId ?? '', !!matterId);
  return { ...overview, data: overview.data && recipientsOf(overview.data) };
}
