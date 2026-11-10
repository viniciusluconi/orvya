import type { ServiceHeartbeat } from '@prisma/client';
import type { IntegrationState } from '../integrationConfig';
import { readJusbrConfig } from '../jusbr/config';
export function mask(_field: string, value?: string) {
  return value ? `••••${value.slice(-4)}` : null;
}
export function integrationStatus(
  kind: 'DATAJUD' | 'JUSBR',
  state: IntegrationState,
  heartbeat: ServiceHeartbeat | null | undefined,
): 'NOT_CONFIGURED' | 'OFF' | 'PROBLEM' | 'WORKING' | 'UNVERIFIED' {
  if (kind === 'DATAJUD' ? !state.secrets.apiKey : !readJusbrConfig(state).account) return 'NOT_CONFIGURED';
  if (!state.enabled) return 'OFF';
  const time = (ok: boolean) =>
    Math.max(
      heartbeat?.ok === ok ? heartbeat.lastSeenAt.getTime() : 0,
      state.lastTestOk === ok ? (state.lastTestAt?.getTime() ?? 0) : 0,
    );
  if (!time(true) && !time(false)) return 'UNVERIFIED';
  return time(false) > time(true) ? 'PROBLEM' : 'WORKING';
}
