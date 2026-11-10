import { createHash, randomUUID } from 'node:crypto';
import { db } from '../db';
import { CnjLimitError } from './errors';
import type { CnjService } from './http';
import { recordCnjMetric } from './metrics';
import { assertCnjOwnership, routineSignal, underSharedRequest } from './ownership';

/** Parâmetros em ordem estável (chaves ordenadas, datas em ISO) para o hash. */
function canonical(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, canonical(item)]),
    );
  return value;
}

/** Só o hash dos parâmetros da consulta entra na chave; os parâmetros nunca aparecem em logs. */
export function requestFingerprint(parts: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(parts)))
    .digest('hex');
}

/** Maior resultado guardado para os consumidores sobrepostos (caracteres do JSON, ~4 MB). */
const MAX_SHARED_RESULT_CHARS = 4 * 1024 * 1024;

/** Uma execução por consulta entre instâncias; resultados completos curtos, nunca erros/parciais. */
export async function coalesceCnj<T>(
  service: CnjService,
  identity: unknown,
  task: () => Promise<T>,
  options: {
    waitPause: boolean;
    ttlMs?: number;
    cacheable?: (value: T) => boolean;
  },
): Promise<T> {
  const key = `${service}:${requestFingerprint(identity)}`;
  const token = randomUUID();
  const leaseMs = 30_000;
  const deadline = Date.now() + (options.waitPause ? 60_000 : 15_000);
  let counted = false;
  for (;;) {
    await assertCnjOwnership();
    const [existing] = await db.$queryRaw<{ result: T | null }[]>`
      SELECT "result" FROM "ApiRequestLease" WHERE "key" = ${key} AND "result" IS NOT NULL AND "expiresAt" > clock_timestamp()`;
    if (existing?.result !== null && existing?.result !== undefined) {
      await recordCnjMetric(service, {
        cacheHits: 1,
        coalesced: counted ? 0 : 1,
      });
      return existing.result;
    }
    const reservationStarted = Date.now();
    const acquired = await db.$queryRaw<{ token: string }[]>`
      INSERT INTO "ApiRequestLease" ("key", "service", "token", "leaseUntil", "expiresAt")
      VALUES (${key}, ${service}::"ServiceName", ${token}, clock_timestamp() + interval '30 seconds', clock_timestamp() + interval '30 seconds')
      ON CONFLICT ("key") DO UPDATE SET "token" = EXCLUDED."token", "result" = NULL,
        "leaseUntil" = EXCLUDED."leaseUntil", "expiresAt" = EXCLUDED."expiresAt"
      WHERE "ApiRequestLease"."leaseUntil" <= clock_timestamp()
        AND ("ApiRequestLease"."result" IS NULL OR "ApiRequestLease"."expiresAt" <= clock_timestamp())
      RETURNING "token"`;
    if (acquired.length) {
      const controller = new AbortController();
      const ownerSignal = routineSignal();
      const signal = ownerSignal ? AbortSignal.any([ownerSignal, controller.signal]) : controller.signal;
      let renewing = false;
      let finished = false;
      let localExpiry = reservationStarted + leaseMs;
      let expiryTimer: NodeJS.Timeout | undefined;
      const watchExpiry = () => {
        clearTimeout(expiryTimer);
        expiryTimer = setTimeout(() => controller.abort(), Math.max(1, localExpiry - Date.now()));
        expiryTimer.unref();
      };
      watchExpiry();
      const timer = setInterval(() => {
        if (renewing) return;
        renewing = true;
        const renewalStarted = Date.now();
        void db.$executeRaw`
          UPDATE "ApiRequestLease" SET "leaseUntil" = clock_timestamp() + interval '30 seconds', "expiresAt" = clock_timestamp() + interval '30 seconds'
          WHERE "key" = ${key} AND "token" = ${token} AND "result" IS NULL AND "leaseUntil" > clock_timestamp()`
          .then((count) => {
            if (finished) return;
            if (!count || signal.aborted || Date.now() >= localExpiry) controller.abort();
            else {
              localExpiry = renewalStarted + leaseMs;
              watchExpiry();
            }
          })
          .catch(() => {
            if (!finished) controller.abort();
          })
          .finally(() => {
            renewing = false;
          });
      }, leaseMs / 3);
      timer.unref();
      try {
        await recordCnjMetric(service, { cacheMisses: 1 });
        if (signal.aborted || Date.now() >= localExpiry) throw new CnjLimitError('BUSY', 1_000);
        const value = await underSharedRequest(signal, task);
        await assertCnjOwnership();
        if (signal.aborted) throw new CnjLimitError('BUSY', 1_000);
        finished = true;
        clearInterval(timer);
        clearTimeout(expiryTimer);
        const serialized = !options.cacheable || options.cacheable(value) ? JSON.stringify(value) : null;
        // Resultado grande (histórico com milhares de comunicações chega a dezenas de MB): não
        // é guardado para os consumidores sobrepostos, que repetem a consulta. Antes, todo lote ia
        // para o banco por 15 s (memória do worker, TOAST e WAL a cada rodada).
        if (serialized !== null && serialized.length <= MAX_SHARED_RESULT_CHARS) {
          const count = await db.$executeRaw`
            UPDATE "ApiRequestLease" SET "result" = ${serialized}::jsonb, "leaseUntil" = clock_timestamp(),
              "expiresAt" = clock_timestamp() + (${options.ttlMs ?? 15_000}::integer * interval '1 millisecond')
            WHERE "key" = ${key} AND "token" = ${token} AND "leaseUntil" > clock_timestamp()`;
          if (!count) throw new CnjLimitError('BUSY', 1_000);
        } else {
          await db.$executeRaw`DELETE FROM "ApiRequestLease" WHERE "key" = ${key} AND "token" = ${token}`;
        }
        return value;
      } catch (error) {
        await db.$executeRaw`DELETE FROM "ApiRequestLease" WHERE "key" = ${key} AND "token" = ${token}`.catch(
          () => undefined,
        );
        throw error;
      } finally {
        clearInterval(timer);
        clearTimeout(expiryTimer);
      }
    }
    if (!counted) {
      await recordCnjMetric(service, { coalesced: 1 });
      counted = true;
    }
    if (Date.now() >= deadline || routineSignal()?.aborted) throw new CnjLimitError('BUSY', 1_000);
    await new Promise<void>((resolve) => setTimeout(resolve, 200 + Math.floor(Math.random() * 200)));
  }
}
