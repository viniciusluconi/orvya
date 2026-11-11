/** Contratos da revisão por IA (GET/POST /superadmin/reviews...). */
export type ReviewStatus = 'QUEUED' | 'RUNNING' | 'INTEGRO' | 'NAO_INTEGRO' | 'ERROR' | 'CANCELED';

export const REVIEW_STATUS_LABEL: Record<ReviewStatus, string> = {
  QUEUED: 'Na fila',
  RUNNING: 'Em andamento',
  INTEGRO: 'Íntegro',
  NAO_INTEGRO: 'Não íntegro',
  ERROR: 'Erro',
  CANCELED: 'Cancelada',
};

export const REVIEW_STATUS_TONE: Record<ReviewStatus, 'accent' | 'success' | 'danger' | 'muted' | 'warning'> = {
  QUEUED: 'muted',
  RUNNING: 'accent',
  INTEGRO: 'success',
  NAO_INTEGRO: 'danger',
  ERROR: 'danger',
  CANCELED: 'muted',
};

export const isReviewActive = (status?: ReviewStatus | null) => status === 'QUEUED' || status === 'RUNNING';

export interface ReviewTarget {
  key: string;
  kind: 'module' | 'integration';
  name: string;
  scope: string;
  docPath: string;
  lastReview: { id: string; status: ReviewStatus; finishedAt: string | null; startedAt: string | null; availableAt: string | null } | null;
}

export interface ReviewCatalog {
  targets: ReviewTarget[];
  blockers: string[];
  running: { id: string; key: string; status: ReviewStatus } | null;
  settings: { mode: string; model: string; modelLabel: string; effort: string };
}

export interface ReviewUsage { input: number; output: number; cacheRead: number; cacheWrite: number; turns: number }

export interface ReviewRow {
  id: string;
  targetKey: string;
  targetName: string;
  kind: 'module' | 'integration';
  status: ReviewStatus;
  summary: string | null;
  requestedBy: { id: string; name: string } | null;
  model: string | null;
  effort: string | null;
  mode: string | null;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  usage: ReviewUsage | null;
}

export interface ReviewFinding { title: string; severity: 'alta' | 'media' | 'baixa'; file: string | null; fixed: boolean; detail: string }

export interface ReviewDetail extends ReviewRow {
  findings: ReviewFinding[];
  changedFiles: string[];
  checks: { key: string; label: string; ok: boolean }[];
  log: string;
  cancelRequested: boolean;
  heartbeatAt: string | null;
  availableAt: string | null;
  docPath: string;
}
