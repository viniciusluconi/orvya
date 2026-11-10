import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable } from '@nestjs/common';

export interface NotifyInput {
  category: string;
  title: string;
  body?: string | null;
  link?: string | null;
  important?: boolean;
  prefKey?: string;
  email?: boolean;
  tenantId?: string;
}

export interface CollectedAlert {
  userIds: string[];
  input: NotifyInput;
}

const collected = new AsyncLocalStorage<CollectedAlert[]>();

/**
 * Shim de modules/alerts/alerts.service.ts. Alertas, SSE e e-mail são do Laravel: a captura de publicações registra
 * aqui o que deveria avisar e a rota devolve a lista em `alerts`, que o Laravel entrega com seu `AlertsService`.
 */
export async function collectAlerts<T>(work: () => Promise<T>): Promise<{ result: T | null; alerts: CollectedAlert[] }> {
  const alerts: CollectedAlert[] = [];
  const result = await collected.run(alerts, work);
  return { result: result ?? null, alerts };
}

@Injectable()
export class AlertsService {
  async notify(userIds: string[] | string, input: NotifyInput): Promise<number> {
    const ids = [...new Set((Array.isArray(userIds) ? userIds : [userIds]).filter(Boolean))];
    if (ids.length) collected.getStore()?.push({ userIds: ids, input });
    return ids.length;
  }
}
