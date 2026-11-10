import { createHash } from 'node:crypto';
import { Prisma, type PublicLookupKind } from '@prisma/client';
import { db } from '../db';
import { holdsOperationLease, withOperationLease } from '../operationLease';
import { PublicCourtError } from './types';

/** PostgreSQL é a fila/cache comum ao app e aos workers. Nenhuma transação permanece aberta
 * durante a coleta. O cancelamento do consumidor encerra só sua espera; a coleta tem prazo próprio. */
export const SHARED_TIMING = {
  pollMs: 250,
  maxRunMs: 210_000,
  lookupAgeMs: 900_000,
  monitoringAgeMs: 86_400_000,
};

export function publicCollectionKey(source: string, digits: string, parameters: unknown): string {
  const canonical = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(canonical)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([key, item]) => [key, canonical(item)]),
          )
        : value;
  const jsonParameters: unknown = parameters === undefined ? null : JSON.parse(JSON.stringify(parameters));
  return createHash('sha256')
    .update(
      JSON.stringify([
        source,
        digits.replace(/\D/g, ''),
        source === 'JUSBR' ? 'PUBLIC_PHASES' : 'G1',
        canonical(jsonParameters),
      ]),
    )
    .digest('hex');
}

type SharedOptions<T> = {
  source: string;
  digits: string;
  parameters: unknown;
  kind: PublicLookupKind;
  tenantId: string | null;
  waitMs: number;
  signal?: AbortSignal;
  /** Sinal novo de mudança invalida qualquer resultado coletado antes dele, inclusive erros. */
  freshAfter?: Date | null;
  validate: (value: unknown) => T | null;
  /** Uma coleta que usou conta autenticada pertence somente ao executor, sem cache nem distribuição. */
  shareable?: (value: T) => boolean;
  ttl: (value: T) => number;
  captcha: (value: T) => boolean;
  task: (signal: AbortSignal, previous: T | null, collectionId: string) => Promise<T>;
};

export type SharedResult<T> = { value: T; collectedAt: Date; reused: boolean; collectionId: string };
const running = new Map<string, Promise<unknown>>();

export async function sharedPublicCollect<T>(options: SharedOptions<T>): Promise<SharedResult<T>> {
  const id = publicCollectionKey(options.source, options.digits, options.parameters);
  // Enriquecimento (item 1.3): cache de 24 h, como no monitoramento.
  const maxAge =
    options.kind === 'MONITORING' || options.kind === 'ENRICHMENT'
      ? SHARED_TIMING.monitoringAgeMs
      : SHARED_TIMING.lookupAgeMs;
  const deadline = Date.now() + options.waitMs;
  let leader = false;
  let individual: SharedResult<T> | null = null;
  async function cached(): Promise<SharedResult<T> | null> {
    const row = await db.publicCollection.findUnique({ where: { id } });
    if (
      !row ||
      row.expiresAt.getTime() <= Date.now() ||
      Date.now() - row.collectedAt.getTime() >= maxAge ||
      (options.freshAfter && row.collectedAt < options.freshAfter)
    )
      return null;
    const value = options.validate(row.payload);
    return value === null || options.shareable?.(value) === false
      ? null
      : { value, collectedAt: row.collectedAt, reused: true, collectionId: id };
  }
  async function collect(): Promise<boolean> {
    return withOperationLease(
      `public-collection:${id}`,
      {
        maxMs: SHARED_TIMING.maxRunMs,
        busy: () => new PublicCourtError('BUSY'),
      },
      async (lease) => {
        if (await cached()) return false;
        // Marcar o executor antes de publicar: outro SELECT pode enxergar o commit antes de a
        // confirmação chegar à Promise local, sem transformar o próprio executor em reutilização.
        leader = true;
        const previous = await db.publicCollection.findUnique({ where: { id } });
        const controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, lease.signal!]);
        const timer = setTimeout(
          () => controller.abort(new PublicCourtError('TIMEOUT')),
          SHARED_TIMING.maxRunMs,
        );
        timer.unref();
        try {
          // A coleta precisa ter começado após o sinal. Carimbá-la só ao terminar reutilizaria
          // uma resposta que já estava em andamento quando uma mudança nova chegou.
          const collectedAt = new Date();
          const value = await options.task(signal, previous ? options.validate(previous.payload) : null, id);
          signal.throwIfAborted();
          if (options.shareable?.(value) === false) {
            // A configuração pode mudar entre a admissão e o transporte. Só esta chamada guarda
            // o resultado em memória; consumidores à espera executam a própria coleta.
            individual = { value, collectedAt, reused: false, collectionId: id };
            return false;
          }
          // Revalidar a posse na gravação impede um executor atrasado de substituir resultado novo.
          await db.$transaction(async (tx) => {
            if (!(await holdsOperationLease(tx, lease))) throw new PublicCourtError('BUSY');
            const data = {
              source: options.source,
              numberDigits: options.digits,
              payload: JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue,
              collectedAt,
              expiresAt: new Date(collectedAt.getTime() + options.ttl(value)),
            };
            await tx.publicCollection.upsert({ where: { id }, create: { id, ...data }, update: data });
          });
          return true;
        } finally {
          clearTimeout(timer);
        }
      },
    );
  }
  async function coordinate(): Promise<boolean> {
    const until = Date.now() + SHARED_TIMING.maxRunMs;
    for (;;) {
      if (await cached()) return false;
      try {
        return await collect();
      } catch (error) {
        if (!(error instanceof PublicCourtError && error.code === 'BUSY') || Date.now() >= until) throw error;
        // Um único coordenador local aguarda o outro worker, em vez de cada consumidor
        // consultar o PostgreSQL quatro vezes por segundo durante todo o CAPTCHA.
        await new Promise<void>((resolve) => setTimeout(resolve, SHARED_TIMING.pollMs));
      }
    }
  }
  async function waitFor(promise: Promise<unknown>) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abort: (() => void) | undefined;
    try {
      await Promise.race([
        promise,
        new Promise<void>((resolve, reject) => {
          timer = setTimeout(resolve, Math.max(1, deadline - Date.now()));
          abort = () => reject(options.signal?.reason ?? new Error('Espera cancelada.'));
          options.signal?.addEventListener('abort', abort, { once: true });
          if (options.signal?.aborted) abort();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      if (abort) options.signal?.removeEventListener('abort', abort);
    }
  }
  for (;;) {
    options.signal?.throwIfAborted();
    if (individual) return individual;
    const hit = await cached();
    if (hit) {
      const result = { ...hit, reused: !leader };
      await db.publicCollectionUse.create({
        data: {
          collectionId: id,
          source: options.source,
          numberDigits: options.digits,
          tenantId: options.tenantId,
          kind: options.kind,
          reused: result.reused,
          captchaAvoided: result.reused && options.captcha(hit.value),
          collectedAt: hit.collectedAt,
        },
      });
      return result;
    }
    if (Date.now() >= deadline) throw new PublicCourtError('BUSY');
    if (!running.has(id)) {
      const promise = coordinate().then((published) => {
        leader = published;
      });
      running.set(id, promise);
      // A espera local não é a reserva: outras instâncias usam a mesma WorkerLease no PostgreSQL.
      void promise.catch(() => undefined);
      void promise
        .finally(() => {
          if (running.get(id) === promise) running.delete(id);
        })
        .catch(() => undefined);
    }
    const promise = running.get(id)!;
    await waitFor(promise);
  }
}
