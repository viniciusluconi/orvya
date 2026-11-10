import { AsyncLocalStorage } from 'node:async_hooks';
import { db, type Tx } from './db';
export class RoutineOwnershipError extends Error {
  readonly code = 'BUSY';
  constructor() {
    super('Routine lease expired.');
    this.name = 'RoutineOwnershipError';
  }
}

type Ownership = {
  name: string;
  token: string;
  signal: AbortSignal;
  alive: () => boolean;
};
const context = new AsyncLocalStorage<Ownership>();

export function routineSignal(): AbortSignal | undefined {
  return context.getStore()?.signal;
}

/** Na transação de gravação, mantém o lease travado até o commit (fencing). */
export async function assertRoutineOwnership(tx?: Tx): Promise<void> {
  const owner = context.getStore();
  if (!owner) return; // consultas do app não pertencem a uma rotina do worker
  if (owner.signal.aborted || !owner.alive()) throw new RoutineOwnershipError();
  const rows = tx
    ? await tx.$queryRaw<{ name: string }[]>`
        SELECT "name" FROM "WorkerLease" WHERE "name" = ${owner.name} AND "token" = ${owner.token}
          AND "expiresAt" > clock_timestamp() FOR SHARE`
    : await db.$queryRaw<{ name: string }[]>`
        SELECT "name" FROM "WorkerLease" WHERE "name" = ${owner.name} AND "token" = ${owner.token}
          AND "expiresAt" > clock_timestamp()`;
  if (rows.length === 0) throw new RoutineOwnershipError();
}
