import { useQuery } from '@tanstack/react-query';
import { hasPlatformPermission } from '@orvya/shared';
import { ApiError, api } from '@/lib/api';
import { useMe } from '@/lib/auth';

// Tipos e hooks do módulo ops (respostas de /api/v1/superadmin/ops/**).

export interface ServerRow {
  id: string;
  name: string;
  hostname: string;
  agentUrl: string;
  agentKeyId: string;
  isPrimary: boolean;
  isActive: boolean;
  status: 'ONLINE' | 'UNREACHABLE' | 'UNKNOWN' | string;
  lastSeenAt: string | null;
  agentVersion: string | null;
  os: string | null;
  kernel: string | null;
  cpuCount: number | null;
}

export interface Mount {
  mount: string;
  fs: string;
  device?: string;
  total: number;
  used: number;
  free?: number;
  inodesTotal: number;
  inodesUsed: number;
}
export interface Iface {
  name: string;
  rxBps: number;
  txBps: number;
  rxErrors?: number;
  txErrors?: number;
}
export interface CurrentMetrics {
  at: string;
  cpuPct: number;
  cpuPerCore: number[];
  cpuCount: number;
  load: { '1': number; '5': number; '15': number };
  mem: { total: number; used: number; available: number; buffers: number; cached: number };
  swap: { total: number; used: number };
  mounts: Mount[];
  ifaces: Iface[];
  containers: { running: number; total: number } | null;
  uptimeSeconds: number;
}
export interface MetricPoint {
  at: string;
  cpuPct: number;
  cpuPctMax: number | null;
  memPct: number;
  swapPct: number;
  diskPct: number;
  netRxBps: number;
  netTxBps: number;
  load1: number;
  mounts: Record<string, number>;
}
export interface MetricsHistory {
  resolution: 'RAW' | '5M' | '1H';
  from: string;
  to: string;
  points: MetricPoint[];
}

export interface OperationRow {
  id: string;
  serverId: string;
  kind: string;
  target: string;
  status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'REJECTED';
  actorId: string;
  actorName: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  error: string | null;
  hasOutput: boolean;
  confirmLevel: string | null;
}
export interface OperationDetail extends Omit<OperationRow, 'hasOutput' | 'actorName'> {
  output: string | null;
  params: Record<string, unknown>;
  result: unknown;
  actor: { id: string; name: string; email: string } | null;
}

export interface Page<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface Violation {
  path: string;
  rule: string;
  message: string;
}

export const OPS = '/superadmin/ops';
export const dockerBase = (serverId: string) => `${OPS}/servers/${encodeURIComponent(serverId)}/docker`;

/** O agente está fora do ar (503 AGENT_UNREACHABLE)? */
export const isAgentDown = (e: unknown) => e instanceof ApiError && e.code === 'AGENT_UNREACHABLE';

/** SUPPORT não tem `platform.ops.write`: ações de mutação não são renderizadas. */
export function useOpsPerms() {
  const me = useMe();
  return { canWrite: hasPlatformPermission(me.user.platformRole, 'platform.ops.write', me.user), isSupport: me.user.platformRole === 'SUPPORT' };
}

export function useServers() {
  return useQuery({ queryKey: ['ops', 'servers'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<ServerRow[]>(`${OPS}/servers`, undefined, { signal }), refetchInterval: 60_000 });
}

export function useFiringCount() {
  return useQuery({ queryKey: ['ops', 'alerts', 'firing'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ id: string; state: string }[]>(`${OPS}/alerts/firing`, undefined, { signal }), refetchInterval: 60_000 });
}

export interface ContainerRow {
  id: string;
  shortId: string;
  name: string;
  image: string;
  state: string;
  status: string;
  created: string;
  project: string | null;
  service: string | null;
  protected: boolean;
  role: string | null;
  managed: boolean;
  ports: { ip: string | null; publicPort: number | null; privatePort: number; type: string }[];
  networks: string[];
  mounts: { type: string; name: string | null; source: string; destination: string }[];
  cpuPct: number | null;
  memUsage: number | null;
  memLimit: number | null;
}
