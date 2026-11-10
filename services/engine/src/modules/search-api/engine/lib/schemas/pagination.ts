export type PageQuery = { limit: number; cursor: number };
export function toPage<T>(items: T[], total: number, query: PageQuery) {
  return {
    items,
    total,
    nextCursor: query.cursor + items.length < total ? String(query.cursor + items.length) : null,
  };
}
