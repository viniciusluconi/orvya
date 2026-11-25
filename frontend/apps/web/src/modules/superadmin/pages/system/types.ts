/** Sistema no Painel do Super Admin (GET /superadmin/system e afins). */

export interface Resources {
  cpu: { percent: number | null; cores: number | null; load: number[] | null };
  memory: { percent: number | null; usedMb: number | null; totalMb: number | null };
  disk: { percent: number | null; usedGb: number | null; totalGb: number | null };
  network: { rxBps: number | null; txBps: number | null; rxTotal: number | null; txTotal: number | null; interface: string | null; host: boolean };
  history: { t: number; cpu: number | null; mem: number | null; disk: number | null; rx: number | null; tx: number | null }[];
}

export type ReleaseStatus = 'PENDING' | 'RUNNING' | 'SUCCESS' | 'FAILED' | 'CANCELED';

export interface Release {
  id: string;
  version: string;
  previousVersion: string | null;
  /** Notas da versão (um campo só desde 25/11/2026). */
  notes: string;
  /** "Alterações realizadas" das versões anteriores ao campo único; vazio nas novas. */
  changes: string[];
  status: ReleaseStatus;
  statusLabel: string;
  log: string | null;
  requestedBy: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface RecentError {
  at: string;
  level: string;
  message: string;
  exception: string | null;
}

/** Notas salvas no CHANGELOG.md para a próxima versão, enquanto ela não é publicada. */
export interface ReleaseNotesDraft {
  version: string;
  notes: string;
  savedAt: string | null;
  savedBy: string | null;
}

export interface SystemPanelData {
  version: { current: string; gitSha: string | null; laravel: string; php: string; environment: string; debug: boolean };
  deployAgent: boolean;
  hostAgent: boolean;
  actions: { key: string; label: string }[];
  errors: RecentError[];
  releases: Release[];
  active: Release | null;
  releaseNotes: ReleaseNotesDraft | null;
  ai: { usable: boolean; model: string };
  executor: { available: boolean };
  github: { enabled: boolean; configured: boolean };
}

export interface ReleaseStatusResponse {
  version: string;
  active: Release | null;
}

export interface HostRequest {
  id: string;
  op: 'hostname' | 'dns' | null;
  label: string;
  value: string | null;
  user: string | null;
  at: string | null;
  status: 'pending' | 'running' | 'success' | 'failed';
  statusLabel: string;
  log: string | null;
}

export interface VpsData {
  vps: {
    hostname: string | null;
    os: string | null;
    kernel: string | null;
    cpu: string | null;
    cores: number | null;
    ipv4: string | null;
    ipv6: string | null;
    dns: string[];
    hostMounted: boolean;
    uptimeSeconds: number | null;
  };
  agent: { installed: boolean; maxDns: number };
  requests: HostRequest[];
}
