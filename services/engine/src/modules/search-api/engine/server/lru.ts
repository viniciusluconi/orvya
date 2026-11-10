/**
 * Cache em memória com limite de itens e validade (LRU + TTL). Único jeito de guardar dados em
 * cache no nível do módulo: nada cresce sem limite no processo.
 */
export class LruCache<K, V> {
  private readonly entries = new Map<K, { value: V; expiresAt: number }>();

  constructor(
    private readonly max: number,
    private readonly ttlMs: number,
  ) {}

  /** Valor ainda válido (o item passa a ser o mais recente) ou `undefined`. */
  get(key: K): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  has(key: K): boolean {
    return this.get(key) !== undefined;
  }

  /** Grava o valor; acima do limite, descarta os itens usados há mais tempo. */
  set(key: K, value: V, ttlMs: number = this.ttlMs): void {
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt: Date.now() + ttlMs });
    while (this.entries.size > this.max) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }

  delete(key: K): void {
    this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }

  /** Remove os itens vencidos (chamado por quem guarda muitas chaves de vida curta). */
  prune(): void {
    const now = Date.now();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(key);
    }
  }

  get size(): number {
    return this.entries.size;
  }
}

/**
 * Objeto único por processo, guardado em `globalThis`: no `next dev` a recarga automática
 * reavalia os módulos, e sem isso cada recarga criaria um novo cache (ou cliente) ao lado do antigo.
 */
export function processSingleton<T>(name: string, create: () => T): T {
  const store = globalThis as unknown as Record<symbol, unknown>;
  const key = Symbol.for(`orvya.${name}`);
  if (!(key in store)) store[key] = create();
  return store[key] as T;
}
