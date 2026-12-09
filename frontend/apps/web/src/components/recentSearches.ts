import type { SearchResult } from '@/modules/search/types';

export type RecentItem = Pick<SearchResult, 'id' | 'type' | 'title' | 'link'>;
const TYPES = new Set([
  'task',
  'deadline',
  'hearing',
  'event',
  'lawsuit',
  'case',
  'appeal',
  'incident',
  'consultation',
  'contact',
]);
export const recentItemsKey = (userId: string, tenantId: string | null) =>
  `orvya:recent-items:${JSON.stringify([userId, tenantId])}`;

export function normalizeRecentSearches(values: unknown): RecentItem[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  return values
    .filter((value): value is RecentItem => {
      if (!value || typeof value !== 'object') return false;
      const { id, type, title, link } = value;
      if (
        typeof id !== 'string' ||
        !id ||
        !TYPES.has(type) ||
        typeof title !== 'string' ||
        !title.trim() ||
        typeof link !== 'string' ||
        !link.startsWith('/app/')
      )
        return false;
      const key = `${type}:${id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map(({ id, type, title, link }) => ({ id, type, title: title.trim(), link }))
    .slice(0, 5);
}

export function readRecentSearches(key: string): RecentItem[] {
  try {
    return normalizeRecentSearches(JSON.parse(localStorage.getItem(key) ?? '[]'));
  } catch {
    return [];
  }
}

export function writeRecentSearches(key: string, values: RecentItem[]): RecentItem[] {
  const items = normalizeRecentSearches(values);
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    /* A pesquisa continua sem armazenamento local. */
  }
  return items;
}

export function rememberRecentItem(key: string, item: RecentItem): RecentItem[] {
  return writeRecentSearches(key, [item, ...readRecentSearches(key)]);
}
