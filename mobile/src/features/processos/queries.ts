import { useQuery, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { MatterDetail, MatterListItem, MatterOverview, MattersPage } from './types';

// Outras áreas a importam daqui.
export { useRefetchOnFocus } from '@/lib/lists';

/** O detalhe com as contagens das seções. */
export function useMatterOverview(id: string, enabled = true) {
  return useQuery({
    queryKey: ['matters', id, 'overview'],
    queryFn: ({ signal }) => api.get<MatterOverview>(`/matters/${id}/overview`, undefined, { signal }),
    enabled,
  });
}

/** Um andamento, guardado pela lista para o formulário abrir na hora. */
export const movementKey = (matterId: string, movementId: string) => [
  'matters',
  matterId,
  'movement',
  movementId,
];

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * Posição numa lista da API, no formato de `nextCursor` (Core/Support/Pagination.php), para começar no meio dela. A
 * codificação é feita aqui porque `btoa` não é garantido fora do navegador.
 */
export function offsetCursor(offset: number): string {
  const bytes = [...JSON.stringify({ o: offset })].map((char) => char.charCodeAt(0));
  let cursor = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const group = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const digits = Math.min(3, bytes.length - i) + 1;
    for (let j = 0; j < digits; j++) cursor += BASE64[(group >> (18 - j * 6)) & 63];
  }
  return cursor;
}

/** Mostra uma alteração na lista e no detalhe antes de a resposta chegar. */
export function patchMatter(
  client: QueryClient,
  id: string,
  change: Partial<MatterListItem & MatterDetail>,
): void {
  client.setQueriesData<InfiniteData<MattersPage>>(
    { queryKey: ['matters', 'list'] },
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) => ({
          ...page,
          items: page.items.map((item) => (item.id === id ? { ...item, ...change } : item)),
        })),
      },
  );
  client.setQueryData<MatterOverview>(
    ['matters', id, 'overview'],
    (data) => data && { ...data, matter: { ...data.matter, ...change } },
  );
}
