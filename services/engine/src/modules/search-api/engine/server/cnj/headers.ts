/**
 * Cabeçalhos de controle de taxa das respostas do CNJ.
 *
 * DOCUMENTADO PELO CNJ: `x-ratelimit-limit` (quantidade da janela) e `x-ratelimit-remaining`
 * (saldo) na Comunica; após 429, aguardar 1 minuto. RECOMENDAÇÃO TÉCNICA: `Retry-After` do HTTP
 * (segundos ou data) e `RateLimit-Limit`/`-Remaining`/`-Reset` padronizados. Qualquer outro
 * cabeçalho de limite (ex.: `x-ratelimit-reset`, de unidade não documentada) e valores fora do
 * formato ficam em `unknown`: não são interpretados nem usados no ritmo, que segue os conhecidos,
 * a janela estimada de 60 s e a pausa dos 429.
 */
export type RateHeaders = {
  limit: number | null;
  remaining: number | null;
  resetMs: number | null;
  retryAfterMs: number | null;
  /** Cabeçalhos de limite desta resposta (para o painel; sem credenciais). */
  values: Record<string, string>;
  /** Cabeçalhos de limite sem interpretação confirmada nesta resposta (ignorados). */
  unknown: string[];
};

/**
 * Teto padrão do parser e maior prazo aceito de `RateLimit-Reset`. O limitador preserva
 * `Retry-After` integralmente em todos os serviços. Valores numéricos de
 * `Retry-After` com aparência de instante são descartados separadamente por `EPOCH_LIKE_MS`.
 */
export const MAX_RATE_WAIT_MS = 60 * 60_000;

const KNOWN = new Set([
  'x-ratelimit-limit',
  'x-ratelimit-remaining',
  'ratelimit-limit',
  'ratelimit-remaining',
  'ratelimit-reset',
  'retry-after',
]);

function integer(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value.trim())) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n <= 2_147_483_647 ? n : null;
}

/** Prazo em segundos acima do qual o `Retry-After` é um instante (segundos desde 1970), não um prazo. */
const EPOCH_LIKE_MS = 7 * 24 * 60 * 60_000;

/**
 * `Retry-After`: segundos (inteiros ou com fração) ou data HTTP; `null` = ilegível. Prazo maior que
 * o teto escolhido vale o teto (o limitador usa Infinity). Só o número com aparência de instante é ignorado.
 */
function retryAfter(
  raw: string | undefined,
  serverDate: string | undefined,
  now: number,
  maxMs: number,
): number | null {
  const text = raw?.trim();
  if (!text) return null;
  let ms: number;
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    ms = Math.ceil(Number(text) * 1000);
    if (!Number.isFinite(ms) || ms > EPOCH_LIKE_MS) return null;
  } else {
    const at = Date.parse(text);
    if (!Number.isFinite(at)) return null;
    const server = Date.parse(serverDate ?? '');
    ms = Math.max(0, at - (Number.isFinite(server) ? server : now));
  }
  return Number.isFinite(ms) ? Math.min(ms, maxMs) : null;
}

export function readRateHeaders(
  headers: Record<string, string | undefined>,
  now: number,
  retryAfterMaxMs = MAX_RATE_WAIT_MS,
): RateHeaders {
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers))
    if (value !== undefined && /^(x-)?rate-?limit(?:[-_]|$)|^retry-after$/.test(key))
      values[key] = value.slice(0, 500);
  const retryAfterMs = retryAfter(headers['retry-after'], headers.date, now, retryAfterMaxMs);
  const reset = integer(headers['ratelimit-reset']);
  const resetMs = reset !== null && reset * 1000 <= MAX_RATE_WAIT_MS ? reset * 1000 : null;
  const rawLimit = integer(headers['x-ratelimit-limit']) ?? integer(headers['ratelimit-limit']);
  const limit = rawLimit !== null && rawLimit > 0 ? rawLimit : null;
  const remaining = integer(headers['x-ratelimit-remaining']) ?? integer(headers['ratelimit-remaining']);
  const interpreted = (key: string): boolean => {
    if (!KNOWN.has(key)) return false;
    if (key === 'retry-after') return retryAfterMs !== null;
    if (key === 'ratelimit-reset') return resetMs !== null;
    const value = integer(values[key]);
    return value !== null && (!key.endsWith('limit') || value > 0);
  };
  return {
    limit,
    remaining,
    resetMs,
    retryAfterMs,
    values,
    unknown: Object.keys(values).filter((key) => !interpreted(key)),
  };
}
