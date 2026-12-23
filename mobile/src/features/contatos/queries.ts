import { useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useCursorList, type CursorPage } from '@/lib/lists';
import { useRefreshAreas } from '@/lib/refresh';
import { queryOf, type ContactFilters } from './filters';
import { findByChannel } from './find';
import type { Contact, ContactListItem, ContactNotification, ContactsPage, ContactSummary } from './types';

async function fetchContacts(filters: ContactFilters, cursor: string | undefined, signal: AbortSignal) {
  const page = await api.get<ContactsPage>(
    '/contacts',
    { ...queryOf(filters), limit: 30, cursor },
    { signal },
  );
  if (page.items.length || cursor) return page;
  // Nada pelo nome: o texto pode ser um telefone ou um e-mail colado. Os outros filtros continuam valendo.
  const ids = (await findByChannel(filters.q, signal)).map(({ id }) => id);
  if (!ids.length) return page;
  return api.get<ContactsPage>('/contacts', { ...queryOf({ ...filters, q: '' }), ids }, { signal });
}

export function useContacts(filters: ContactFilters) {
  return useCursorList<ContactListItem, ContactsPage>({
    queryKey: ['contacts', 'list', filters],
    fetchPage: (cursor, signal) => fetchContacts(filters, cursor, signal),
  });
}

export const contactKey = (id: string) => ['contacts', 'detail', id];

export function useContact(id: string) {
  return useQuery({
    queryKey: contactKey(id),
    queryFn: ({ signal }) => api.get<Contact>(`/contacts/${id}`, undefined, { signal }),
  });
}

/** Quantidades das seções da ficha. Sem elas, as seções aparecem sem número. */
export function useContactSummary(id: string) {
  return useQuery({
    queryKey: ['contacts', 'summary', id],
    queryFn: ({ signal }) => api.get<ContactSummary>(`/contacts/${id}/summary`, undefined, { signal }),
  });
}

const notificationsKey = (contactId: string) => ['contacts', 'notifications', contactId];

/** Avisos automáticos do contato. A API manda todos de uma vez. */
export function useContactNotifications(contactId: string) {
  return useCursorList<ContactNotification>({
    queryKey: notificationsKey(contactId),
    fetchPage: async (_cursor, signal) => ({
      items: await api.get<ContactNotification[]>(`/contacts/${contactId}/notifications`, undefined, {
        signal,
      }),
      nextCursor: null,
    }),
  });
}

/** Depois de mudar os avisos: a lista já muda com o que o servidor confirmou, sem esperar outra leitura dela. */
export function useNotificationsChange(contactId: string) {
  const client = useQueryClient();
  const refresh = useRefreshAreas();
  return (change: (items: ContactNotification[]) => ContactNotification[]) => {
    client.setQueryData<InfiniteData<CursorPage<ContactNotification>>>(
      notificationsKey(contactId),
      (data) =>
        data && { ...data, pages: data.pages.map((page) => ({ ...page, items: change(page.items) })) },
    );
    void refresh('contacts');
  };
}
