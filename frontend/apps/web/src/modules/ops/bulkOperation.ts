import { api } from '@/lib/api';
import { OPS, type OperationDetail } from './api';

/** A ação em lote só termina quando a operação existente também termina no servidor. */
export async function finishBulkOperation(task: Promise<{ operationId: string }>) {
  const { operationId } = await task;
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    const operation = await api.get<OperationDetail>(`${OPS}/operations/${operationId}`);
    if (operation.status === 'SUCCEEDED') return;
    if (operation.status === 'FAILED' || operation.status === 'REJECTED') throw new Error(operation.error || 'A operação não pôde ser concluída.');
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error('A operação continua no servidor. Consulte o histórico de operações antes de tentar novamente.');
}
