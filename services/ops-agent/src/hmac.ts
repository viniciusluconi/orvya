import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Assinatura HMAC-SHA256 das requisições api → agente (doc 06 §B.2).
 * canonical = METHOD \n PATH_COM_QUERY_ORDENADA \n TIMESTAMP \n NONCE \n ACTOR \n OPERATION_ID \n hex(SHA256(body))
 */
export const HEADERS = {
  keyId: 'x-orvya-key-id',
  timestamp: 'x-orvya-timestamp',
  nonce: 'x-orvya-nonce',
  actor: 'x-orvya-actor',
  operationId: 'x-orvya-operation-id',
  signature: 'x-orvya-signature',
} as const;

/** Caminho com a query ordenada por chave e valor (codificação RFC 3986). */
export function canonicalPath(pathWithQuery: string): string {
  const i = pathWithQuery.indexOf('?');
  const path = i < 0 ? pathWithQuery : pathWithQuery.slice(0, i);
  if (i < 0) return path;
  const pairs: [string, string][] = [];
  for (const [k, v] of new URLSearchParams(pathWithQuery.slice(i + 1))) pairs.push([k, v]);
  if (!pairs.length) return path;
  pairs.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1));
  return `${path}?${pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`;
}

export interface SignParts {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  actor: string;
  operationId: string;
  body: Buffer | string;
}

export const sha256Hex = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

export function canonical(p: SignParts): string {
  return [p.method.toUpperCase(), canonicalPath(p.path), p.timestamp, p.nonce, p.actor, p.operationId, sha256Hex(p.body ?? '')].join('\n');
}

export function sign(secret: string, p: SignParts): string {
  return createHmac('sha256', secret).update(canonical(p)).digest('hex');
}

/** Cache de nonces (LRU por expiração) contra replay. */
export class NonceCache {
  private readonly seen = new Map<string, number>();
  constructor(private readonly ttlMs: number, private readonly max = 100_000) {}
  /** Retorna `false` se o nonce já foi visto dentro do TTL; caso contrário registra e retorna `true`. */
  check(nonce: string, now = Date.now()): boolean {
    this.prune(now);
    const exp = this.seen.get(nonce);
    if (exp !== undefined && exp > now) return false;
    this.seen.set(nonce, now + this.ttlMs);
    if (this.seen.size > this.max) this.seen.delete(this.seen.keys().next().value as string);
    return true;
  }
  private prune(now: number) {
    for (const [k, exp] of this.seen) {
      if (exp > now) break;
      this.seen.delete(k);
    }
  }
  get size() {
    return this.seen.size;
  }
}

export interface VerifyOptions {
  secret: string;
  keyId: string;
  clockSkewSeconds: number;
  nonces: NonceCache;
  now?: number;
}

export type VerifyResult = { ok: true; actor: string; operationId: string } | { ok: false; code: string; message: string };

const hdr = (h: Record<string, string | string[] | undefined>, k: string) => {
  const v = h[k];
  return Array.isArray(v) ? v[0] : v;
};

export function verifyRequest(
  method: string,
  pathWithQuery: string,
  headers: Record<string, string | string[] | undefined>,
  body: Buffer | string,
  o: VerifyOptions,
): VerifyResult {
  const keyId = hdr(headers, HEADERS.keyId);
  const ts = hdr(headers, HEADERS.timestamp);
  const nonce = hdr(headers, HEADERS.nonce);
  const sig = hdr(headers, HEADERS.signature);
  const actor = hdr(headers, HEADERS.actor) ?? '';
  const operationId = hdr(headers, HEADERS.operationId) ?? '';
  if (!keyId || !ts || !nonce || !sig) return { ok: false, code: 'AUTH_MISSING', message: 'Cabeçalhos de autenticação ausentes.' };
  if (keyId !== o.keyId) return { ok: false, code: 'AUTH_UNKNOWN_KEY', message: 'Identificador de chave desconhecido.' };
  const now = o.now ?? Date.now();
  const t = Number(ts);
  if (!/^\d{10,16}$/.test(ts) || !Number.isFinite(t) || Math.abs(now - t) > o.clockSkewSeconds * 1000)
    return { ok: false, code: 'AUTH_TIMESTAMP_SKEW', message: 'Relógio fora da janela permitida.' };
  if (!/^[0-9a-f]{16,64}$/i.test(nonce)) return { ok: false, code: 'AUTH_MISSING', message: 'Nonce inválido.' };
  const expected = sign(o.secret, { method, path: pathWithQuery, timestamp: ts, nonce, actor, operationId, body });
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(sig).toLowerCase(), 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, code: 'AUTH_INVALID_SIGNATURE', message: 'Assinatura inválida.' };
  // nonce só é consumido depois da assinatura válida (evita que terceiros "queimem" nonces)
  if (!o.nonces.check(`${keyId}:${nonce}`, now)) return { ok: false, code: 'AUTH_REPLAY', message: 'Requisição repetida (nonce já utilizado).' };
  return { ok: true, actor, operationId };
}
