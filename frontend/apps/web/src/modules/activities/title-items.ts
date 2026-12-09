import { useQuery, type QueryClient } from '@tanstack/react-query';
import type { ActivityTitleItem, ActivityTitleType } from '@orvya/shared';
import { api } from '@/lib/api';

export const titleItemsKey = (type: ActivityTitleType) => ['activity-title-items', type];
export const titleItemsPath = (type: ActivityTitleType) => `/activity-title-items/${type}`;
export function cacheTitleItem(client: QueryClient, type: ActivityTitleType, item: ActivityTitleItem) {
  client.setQueryData<ActivityTitleItem[]>(titleItemsKey(type), (current = []) =>
    [...current.filter((entry) => entry.id !== item.id), item].sort((a, b) =>
      a.name.localeCompare(b.name, 'pt-BR'),
    ),
  );
  void client.invalidateQueries({ queryKey: titleItemsKey(type) });
}
export function useTitleItems(type: ActivityTitleType) {
  return useQuery({
    queryKey: titleItemsKey(type),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<ActivityTitleItem[]>(titleItemsPath(type), undefined, { signal }),
  });
}
