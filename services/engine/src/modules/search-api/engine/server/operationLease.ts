import { randomUUID } from 'node:crypto';
import { db, type Tx } from './db';
import { instanceId } from './deployment';
import { logServerFailure } from './securityLog';

/**
 * Reserva de uma operação do app entre instâncias, sem transação aberta nem conexão do
 * banco presa enquanto ela chama serviços externos (armazenamento, Asaas): uma linha em
 * `WorkerLease` (nome com o prefixo `app:`) com dono (`token`, novo a cada reserva) e vencimento
 * pelo relógio do banco. Enquanto a operação roda, a reserva é renovada a cada 1/3 do prazo, até
 * `maxMs`; se o processo cair, ela vence em até `ttlMs` e outra chamada assume. A gravação final
 * que depende da posse confere o dono com `holdsOperationLease`, na mesma transação.
 */

export type OperationLease = { name: string; token: string; signal?: AbortSignal };

const APP_LEASE_PREFIX = 'app:';
/** Prazo de cada renovação: um processo encerrado no meio segura a operação por até 1 min. */
const LEASE_TTL_MS = 60_000;

/** `null` se outra chamada detém a reserva ainda válida. */
async function acquireOperationLease(name: string, ttlMs: number): Promise<OperationLease | null> {
  const token = randomUUID();
  const rows = await db.$queryRaw<{ name: string }[]>`
    INSERT INTO "WorkerLease" ("name", "holder", "token", "acquiredAt", "expiresAt")
    VALUES (${name}, ${instanceId()}, ${token}, clock_timestamp(),
      clock_timestamp() + (${ttlMs}::integer * interval '1 millisecond'))
    ON CONFLICT ("name") DO UPDATE SET
      "holder" = EXCLUDED."holder",
      "token" = EXCLUDED."token",
      "acquiredAt" = EXCLUDED."acquiredAt",
      "expiresAt" = EXCLUDED."expiresAt"
    WHERE "WorkerLease"."expiresAt" <= clock_timestamp()
    RETURNING "name"`;
  return rows.length > 0 ? { name, token } : null;
}

/** `false` se a reserva passou para outra chamada (venceu sem renovação e foi assumida). */
async function renewOperationLease(lease: OperationLease, ttlMs: number): Promise<boolean> {
  const updated = await db.$executeRaw`
    UPDATE "WorkerLease"
    SET "expiresAt" = clock_timestamp() + (${ttlMs}::integer * interval '1 millisecond')
    WHERE "name" = ${lease.name} AND "token" = ${lease.token}
      AND "expiresAt" > clock_timestamp()`;
  return updated > 0;
}

async function releaseOperationLease(lease: OperationLease): Promise<void> {
  await db.$executeRaw`
    DELETE FROM "WorkerLease" WHERE "name" = ${lease.name} AND "token" = ${lease.token}`;
}

/**
 * A reserva ainda é desta chamada e está válida? Trava a linha da
 * reserva até o fim de `tx`: quem tentar assumir no meio espera a gravação final terminar.
 */
export async function holdsOperationLease(tx: Tx, lease: OperationLease): Promise<boolean> {
  const rows = await tx.$queryRaw<{ name: string }[]>`
    SELECT "name" FROM "WorkerLease"
    WHERE "name" = ${lease.name} AND "token" = ${lease.token}
      AND "expiresAt" > clock_timestamp()
    FOR UPDATE`;
  return rows.length > 0;
}

/**
 * Roda `task` com a reserva `app:<name>`; reservada por outra chamada → `busy()` (lançado). A
 * reserva sai no fim, com sucesso ou erro. Passado `maxMs`, ela deixa de ser renovada e vence:
 * uma operação parada não segura as próximas para sempre (a gravação final confere a posse).
 */
export async function withOperationLease<T>(
  name: string,
  options: { maxMs: number; busy: () => Error },
  task: (lease: OperationLease) => Promise<T>,
): Promise<T> {
  const ttlMs = LEASE_TTL_MS;
  const lease = await acquireOperationLease(`${APP_LEASE_PREFIX}${name}`, ttlMs);
  if (!lease) throw options.busy();
  const controller = new AbortController();
  lease.signal = controller.signal;
  const startedAt = Date.now();
  const timer = setInterval(
    () => {
      if (Date.now() - startedAt >= options.maxMs) {
        clearInterval(timer);
        controller.abort(new Error('Prazo da reserva esgotado.'));
        return;
      }
      void renewOperationLease(lease, ttlMs)
        .then((kept) => {
          if (!kept) {
            clearInterval(timer);
            controller.abort(new Error('Reserva perdida.'));
          }
        })
        .catch((error) => {
          controller.abort(error);
          logServerFailure('operationLease:renew', error);
        });
    },
    Math.floor(ttlMs / 3),
  );
  timer.unref();
  try {
    return await task(lease);
  } finally {
    clearInterval(timer);
    await releaseOperationLease(lease).catch((error) => logServerFailure('operationLease:release', error));
  }
}
