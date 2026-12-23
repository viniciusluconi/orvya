import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { LookupItem } from '@/components/Select';
import { api } from '@/lib/api';

const keyOf = (id: string | null) => ['contacts', 'name', id];

/**
 * Nome do contato de um filtro. As visões e os endereços do web guardam só o identificador: o nome escolhido na folha fica
 * lembrado, e o que vem de fora é buscado.
 */
export function useContactName(id: string | null) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: keyOf(id),
    queryFn: async ({ signal }) => {
      const page = await api.get<{ items: { name: string }[] }>('/contacts', { ids: id }, { signal });
      return page.items[0]?.name ?? '';
    },
    enabled: !!id,
    staleTime: 300_000,
  });
  return {
    nameOf: (other: string) => (other === id ? (query.data ?? '') : ''),
    remember: (contact: LookupItem) => client.setQueryData(keyOf(contact.id), contact.label),
  };
}
