/**
 * Origem do acesso: de onde veio cada visita, clique e cadastro. Lida da própria URL, sem cookie, sem pixel e sem script
 * de terceiros; levada nos links do site para o host do app e gravada no escritório no cadastro (e no pedido, no
 * checkout). O backend aplica as mesmas regras (`App\Core\Shared\Origin`).
 *
 * Não registra IP, navegador, a URL completa de referência nem histórico de navegação.
 */

export const UTM_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
] as const;
/** Identificadores de clique: Google Ads (gclid; gbraid e wbraid no iPhone), Meta (fbclid) e Microsoft Ads (msclkid). */
export const CLICK_KEYS = ['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid'] as const;
/** Convênio, indicação e cupom: a regra dos códigos de cupom. */
export const CODE_KEYS = ['parceiro', 'indicacao', 'cupom'] as const;
/** Acrescentados uma vez, na chegada: página de entrada (sem a consulta), domínio de referência e momento. */
export const ARRIVAL_KEYS = ['lp', 'src', 'ts'] as const;
export const ORIGIN_KEYS = [...UTM_KEYS, ...CLICK_KEYS, ...CODE_KEYS, ...ARRIVAL_KEYS] as const;

export type OriginKey = (typeof ORIGIN_KEYS)[number];
export type ClickKey = (typeof CLICK_KEYS)[number];
export type Origin = Partial<Record<OriginKey, string>>;

const UTM_RE = /^[A-Za-z0-9_.+-]{1,100}$/;
const CLICK_RE = /^[A-Za-z0-9_-]{1,512}$/;
const CODE_RE = /^[A-Z0-9][A-Z0-9_-]{2,29}$/;
const PATH_RE = /^\/[A-Za-z0-9/_.~%-]{0,299}$/;
const DOMAIN_RE =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/** Domínios do próprio Orvya (não contam como referência). */
const OWN_DOMAINS = ['orvya.net', 'localhost'];

export function isOwnDomain(host: string): boolean {
  const h = host.toLowerCase();
  return OWN_DOMAINS.some((d) => h === d || h.endsWith(`.${d}`)) || h === '127.0.0.1' || h === '[::1]';
}

/** Valor de UTM: sem acento, espaços viram hífen, em minúsculas (google e Google contam juntos). */
export function normalizeUtm(value: string): string | null {
  const v = value.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().replace(/\s+/g, '-').toLowerCase();
  return UTM_RE.test(v) ? v : null;
}

/** Saneia um valor da origem pela regra da chave; inválido some (nunca bloqueia o cadastro). */
export function sanitizeOriginValue(key: OriginKey, raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value) return null;
  if ((UTM_KEYS as readonly string[]).includes(key)) return normalizeUtm(value);
  if ((CLICK_KEYS as readonly string[]).includes(key)) return CLICK_RE.test(value) ? value : null;
  if ((CODE_KEYS as readonly string[]).includes(key)) {
    const code = value.toUpperCase();
    return CODE_RE.test(code) ? code : null;
  }
  if (key === 'lp') return PATH_RE.test(value) ? value : null;
  if (key === 'src') {
    const domain = value.toLowerCase().replace(/^www\./, '');
    return DOMAIN_RE.test(domain) && !isOwnDomain(domain) ? domain : null;
  }
  if (key === 'ts') return TS_RE.test(value) && !Number.isNaN(Date.parse(value)) ? value : null;
  return null;
}

/** Mantém só as chaves conhecidas com valores válidos. */
export function sanitizeOrigin(input: Record<string, unknown> | null | undefined): Origin {
  const out: Origin = {};
  if (!input) return out;
  for (const key of ORIGIN_KEYS) {
    const value = sanitizeOriginValue(key, input[key]);
    if (value !== null) out[key] = value;
  }
  return out;
}

/** Lê a origem de uma consulta (`?utm_source=…`), inclusive `lp`, `src` e `ts` já carregados de outra página. */
export function originFromSearch(search: string): Origin {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const raw: Record<string, string> = {};
  for (const key of ORIGIN_KEYS) {
    const value = params.get(key);
    if (value !== null) raw[key] = value;
  }
  return sanitizeOrigin(raw);
}

/** Domínio de um endereço de referência (só o domínio, sem caminho nem consulta); o próprio Orvya não conta. */
export function referrerDomain(referrer: string): string | null {
  if (!referrer) return null;
  try {
    return sanitizeOriginValue('src', new URL(referrer).hostname);
  } catch {
    return null;
  }
}

const isoSeconds = (d: Date) => `${d.toISOString().slice(0, 19)}Z`;

/**
 * Origem da chegada: os parâmetros da URL e, uma vez, a página de entrada, o domínio de referência e o momento. Sem
 * nenhum parâmetro e sem referência externa, a visita é direta e não há origem a levar.
 */
export function arrivalOrigin(
  location: { pathname: string; search: string },
  referrer: string,
  now = new Date(),
): Origin {
  const origin = originFromSearch(location.search);
  const src = origin.src ?? referrerDomain(referrer);
  const hasSignal =
    Object.keys(origin).some((key) => !(ARRIVAL_KEYS as readonly string[]).includes(key)) || !!src;
  if (!hasSignal) return {};
  return sanitizeOrigin({
    ...origin,
    lp: origin.lp ?? location.pathname,
    src: src ?? undefined,
    ts: origin.ts ?? isoSeconds(now),
  });
}

/** Acrescenta a origem a um link (sem repetir chaves que o link já traz). */
export function withOrigin(href: string, origin: Origin): string {
  const entries = Object.entries(origin).filter(([, v]) => v);
  if (!entries.length) return href;
  const hashAt = href.indexOf('#');
  const hash = hashAt >= 0 ? href.slice(hashAt) : '';
  const base = hashAt >= 0 ? href.slice(0, hashAt) : href;
  const [path, query = ''] = base.split('?', 2);
  const params = new URLSearchParams(query);
  for (const [key, value] of entries) if (!params.has(key)) params.set(key, value as string);
  return `${path}?${params.toString()}${hash}`;
}

/** Plataforma do clique de anúncio, para o relatório e para o destino da conversão. */
export function clickType(origin: Origin): ClickKey | null {
  for (const key of CLICK_KEYS) if (origin[key]) return key;
  return null;
}

/** A origem tem algo além da chegada (campanha, clique, código ou referência)? */
export function hasOrigin(origin: Origin): boolean {
  return Object.keys(origin).length > 0;
}
