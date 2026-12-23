/** Percorre os resultados sem acrescentar as páginas à listagem visível. */
export async function collectCursorResults<T>(
  fetchPage: (cursor: string | undefined) => Promise<{ items: T[]; nextCursor?: string | null }>,
  signal: AbortSignal,
): Promise<T[]> {
  const rows: T[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    signal.throwIfAborted();
    const page = await fetchPage(cursor);
    signal.throwIfAborted();
    rows.push(...page.items);
    cursor = page.nextCursor ?? undefined;
    if (cursor && cursors.has(cursor)) throw new Error('A lista mudou durante a seleção. Tente novamente.');
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return rows;
}

export async function collectNumberedResults<T>(
  fetchPage: (page: number) => Promise<{ items: T[]; total: number; pageSize: number }>,
  signal: AbortSignal,
): Promise<T[]> {
  const rows: T[] = [];
  let pageNumber = 1;
  let pageCount = 1;
  do {
    signal.throwIfAborted();
    const page = await fetchPage(pageNumber);
    signal.throwIfAborted();
    rows.push(...page.items);
    pageCount = Math.ceil(page.total / page.pageSize);
    pageNumber++;
  } while (pageNumber <= pageCount);
  return rows;
}

/** Andamento real: itens já enviados/processados e o total. */
export type BulkProgress = (done: number, total: number) => void;

/**
 * Mantém os limites de cada endpoint e registra falhas sem perder os lotes seguintes. `sizes[i]` é a
 * quantidade de itens do lote que gerou `results[i]`; `onProgress` informa os itens já enviados.
 */
export async function runIdBatches<T>(
  ids: string[],
  size: number,
  run: (batch: string[]) => Promise<T>,
  onProgress?: BulkProgress,
) {
  const results: T[] = [];
  const sizes: number[] = [];
  const failed: string[] = [];
  for (let offset = 0; offset < ids.length; offset += size) {
    const batch = ids.slice(offset, offset + size);
    try {
      results.push(await run(batch));
      sizes.push(batch.length);
    } catch {
      failed.push(...batch);
    }
    onProgress?.(Math.min(ids.length, offset + size), ids.length);
  }
  return { results, sizes, failed };
}

/** Executa as ações individuais com concorrência limitada e mantém o resultado de cada item. */
export async function runBulkItems(
  ids: string[],
  run: (id: string) => Promise<unknown>,
  onProgress?: BulkProgress,
  concurrency = 3,
) {
  const succeeded: string[] = [];
  const failed: { id: string; error: unknown }[] = [];
  const unique = [...new Set(ids)];
  for (let offset = 0; offset < unique.length; offset += concurrency) {
    await Promise.all(
      unique.slice(offset, offset + concurrency).map(async (id) => {
        try {
          await run(id);
          succeeded.push(id);
        } catch (error) {
          failed.push({ id, error });
        }
      }),
    );
    onProgress?.(succeeded.length + failed.length, unique.length);
  }
  return { succeeded, failed };
}

/**
 * Seleção depois de uma ação: saem os registros que deram certo e ficam os que falharam. Pelo botão direito, a ação é num
 * registro só, e o resto da seleção continua como estava.
 */
export const settleSelection = (ids: string[], failed: string[]) => (current: string[]) => {
  const done = new Set(ids);
  const kept = new Set(failed);
  return current.filter((id) => !done.has(id) || kept.has(id));
};
