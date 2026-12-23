import { useQuery, type QueryClient } from '@tanstack/react-query';
import type { ActivityTitleItem, ActivityTitleType, ActivityType } from '@orvya/shared';
import { api } from '@/lib/api';
import { totalBytes, appendFile, type PickedFile } from '@/lib/files';
import type { Activity, ActivityAttachment, ActivityDetail, ActivityDocument, TaskList } from './types';

export const activityKey = (id: string) => ['activities', 'detail', id] as const;

export const useActivity = (id: string | undefined) =>
  useQuery({
    queryKey: activityKey(id ?? ''),
    queryFn: ({ signal }) => api.get<ActivityDetail>(`/activities/${id}`, undefined, { signal }),
    enabled: !!id,
  });

export const useTaskLists = (enabled = true) =>
  useQuery({
    queryKey: ['task-lists', 'all'],
    queryFn: ({ signal }) => api.get<TaskList[]>('/task-lists', undefined, { signal }),
    staleTime: 60_000,
    enabled,
  });

const titlesKey = (type: ActivityTitleType) => ['lookups', 'activity-titles', type] as const;

/** Títulos cadastrados para o tipo, em ordem alfabética. */
export const useActivityTitles = (type: ActivityTitleType) =>
  useQuery({
    queryKey: titlesKey(type),
    queryFn: ({ signal }) =>
      api.get<ActivityTitleItem[]>(`/activity-title-items/${type}`, undefined, { signal }),
    staleTime: 60_000,
  });

/** O título novo entra na lista na hora, para já poder ser escolhido. */
export function addActivityTitle(client: QueryClient, item: ActivityTitleItem) {
  client.setQueryData<ActivityTitleItem[]>(titlesKey(item.type), (current = []) =>
    [...current.filter((other) => other.id !== item.id), item].sort((a, b) =>
      a.name.localeCompare(b.name, 'pt-BR'),
    ),
  );
}

/** Conclui ou cancela, com o texto e os arquivos no mesmo envio. A chave evita guardar os arquivos em dobro na repetição. */
export function closeActivity(
  id: string,
  action: 'complete' | 'cancel',
  { result, files, key }: { result: string; files: PickedFile[]; key: string },
) {
  const text = result.trim();
  const path = `/activities/${id}/${action}`;
  if (!files.length) return api.post<ActivityDetail>(path, text ? { result: text } : {});
  const form = new FormData();
  if (text) form.append('result', text);
  files.forEach((file) => appendFile(form, 'files', file));
  return api.upload<ActivityDetail>(path, form, totalBytes(files), { headers: { 'Idempotency-Key': key } });
}

export function uploadAttachments(id: string, files: PickedFile[]) {
  const form = new FormData();
  files.forEach((file) => appendFile(form, 'files', file));
  return api.upload<ActivityAttachment[]>(`/activities/${id}/attachments`, form, totalBytes(files));
}

export const linkDocuments = (id: string, documentIds: string[]) =>
  api.post<ActivityDocument[]>(`/activities/${id}/documents`, { documentIds });

/**
 * Atividade que a própria pessoa criou há pouco e que confere com a que está no formulário. Serve à nova tentativa depois
 * de um envio sem resposta: o servidor pode ter criado a atividade antes de a conexão cair.
 */
export async function findJustCreated(
  type: ActivityType,
  userId: string,
  matches: (activity: Activity) => boolean,
): Promise<ActivityDetail | null> {
  const page = await api.get<{ items: Activity[] }>('/activities', {
    types: type,
    createdByIds: userId,
    status: 'OPEN',
    sort: 'createdAt:desc',
    limit: 5,
  });
  const recent = Date.now() - 15 * 60_000;
  const found = page.items.find((item) => Date.parse(item.createdAt) > recent && matches(item));
  return found ? api.get<ActivityDetail>(`/activities/${found.id}`) : null;
}
