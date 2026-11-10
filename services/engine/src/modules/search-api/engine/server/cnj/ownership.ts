import { AsyncLocalStorage } from 'node:async_hooks';
import type { Tx } from '../db';
import { assertRoutineOwnership, RoutineOwnershipError } from '../routineOwnership';
import { CnjLimitError } from './errors';

// Todas as rotinas usam o mesmo contexto de posse, inclusive as anteriores às buscas.
// O adaptador preserva o erro esperado pelos clientes CNJ sem criar um segundo lease.
export { routineSignal } from '../routineOwnership';

const requestContext = new AsyncLocalStorage<AbortSignal>();

export function underSharedRequest<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> {
  return requestContext.run(signal, task);
}

export function sharedRequestSignal(): AbortSignal | undefined {
  return requestContext.getStore();
}

function rethrowOwnership(error: unknown): never {
  if (error instanceof RoutineOwnershipError) throw new CnjLimitError('BUSY', 1_000);
  throw error;
}

/** Na transação, trava o lease da rotina até o commit (fencing). */
export async function assertCnjOwnership(tx?: Tx): Promise<void> {
  try {
    await assertRoutineOwnership(tx);
  } catch (error) {
    rethrowOwnership(error);
  }
}
