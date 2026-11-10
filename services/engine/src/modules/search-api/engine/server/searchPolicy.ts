/** Política padrão de todas as modalidades de consulta, públicas e autenticadas. */
export const SEARCH_POLICY = {
  concurrency: 4,
  intervalMs: 3_000,
} as const;
