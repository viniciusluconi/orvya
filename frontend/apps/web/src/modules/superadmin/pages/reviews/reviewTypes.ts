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

/** Tom do selo (`Badge`) de cada situação da revisão. */
export const REVIEW_STATUS_TONE: Record<ReviewStatus, 'info' | 'success' | 'danger' | 'neutral'> = {
  QUEUED: 'neutral',
  RUNNING: 'info',
  INTEGRO: 'success',
  NAO_INTEGRO: 'danger',
  ERROR: 'danger',
  CANCELED: 'neutral',
};

export const isReviewActive = (status?: ReviewStatus | null) => status === 'QUEUED' || status === 'RUNNING';

/** Módulo do Orvya, integração externa ou o design system (a interface inteira: aplicativo, Super Admin e telas públicas). */
export type ReviewKind = 'module' | 'integration' | 'design';

export const REVIEW_KIND_LABEL: Record<ReviewKind, string> = { module: 'Módulo', integration: 'Integração', design: 'Design system' };

/** Seções da aba Alvos, na ordem da página. */
export const REVIEW_KINDS: { kind: ReviewKind; label: string }[] = [
  { kind: 'design', label: 'Design system' },
  { kind: 'module', label: 'Módulos' },
  { kind: 'integration', label: 'Integrações' },
];

/** Textos de cada tipo: "o módulo", "do módulo", "revisado"… */
export const REVIEW_KIND_TEXT: Record<ReviewKind, { noun: string; of: string; reviewed: string; title: string }> = {
  module: { noun: 'o módulo', of: 'do módulo', reviewed: 'revisado', title: 'módulo' },
  integration: { noun: 'a integração', of: 'da integração', reviewed: 'revisada', title: 'integração' },
  design: { noun: 'o design system', of: 'do design system', reviewed: 'revisado', title: 'design system' },
};

export interface ReviewTarget {
  key: string;
  kind: ReviewKind;
  name: string;
  scope: string;
  docPath: string;
  lastReview: { id: string; status: ReviewStatus; finishedAt: string | null; startedAt: string | null; availableAt: string | null } | null;
}

/** IA de uma revisão: ChatGPT (API da OpenAI), Codex CLI (assinatura do ChatGPT), Anthropic (API) ou Claude Code. */
export type ReviewProviderId = 'openai' | 'codex' | 'api' | 'claude_code';

/** Nome de cada IA no histórico e no relatório (o "mode" gravado na revisão). */
export const REVIEW_MODE_LABEL: Record<string, string> = {
  openai: 'ChatGPT (API da OpenAI)',
  codex: 'Codex CLI (assinatura do ChatGPT)',
  api: 'Anthropic (API)',
  claude_code: 'Claude Code',
};

/** Opção do modal "Revisar": a situação da IA, os modelos com as forças aceitas e a sugestão. */
export interface ReviewProvider {
  id: ReviewProviderId;
  label: string;
  description: string;
  /** Integração onde a IA é configurada (Integrações › OpenAI ou › Anthropic). */
  integration: 'openai' | 'anthropic';
  available: boolean;
  /** O que falta para usar esta IA (null quando está pronta). */
  reason: string | null;
  models: { id: string; label: string; efforts: string[] }[];
  defaultModel: string;
  defaultEffort: string;
}

export interface ReviewCatalog {
  targets: ReviewTarget[];
  blockers: string[];
  running: { id: string; key: string; status: ReviewStatus } | null;
  settings: { mode: string; model: string; modelLabel: string; effort: string };
  /** IAs do modal "Revisar", na ordem: ChatGPT, Codex CLI, Anthropic e Claude Code. */
  providers?: ReviewProvider[];
  /** A pré-selecionada: a da última revisão, se pronta, ou a primeira pronta. */
  defaultProvider?: ReviewProviderId | null;
  /** Nomes dos níveis de força do raciocínio. */
  efforts?: { id: string; label: string }[];
}

export interface ReviewUsage { input: number; output: number; cacheRead: number; cacheWrite: number; turns: number }

export interface ReviewRow {
  id: string;
  targetKey: string;
  targetName: string;
  kind: ReviewKind;
  status: ReviewStatus;
  summary: string | null;
  requestedBy: { id: string; name: string } | null;
  model: string | null;
  effort: string | null;
  mode: string | null;
  /** Nome da IA da revisão (ChatGPT, Codex CLI, Anthropic ou Claude Code). */
  modeLabel?: string | null;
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

/**
 * Situação de um alvo pela última revisão (filtro da aba Alvos): precisa de atenção (não íntegro ou erro), em andamento
 * (na fila ou revisando), sem revisão concluída (nunca revisado ou cancelada) ou íntegro.
 */
export type TargetSituation = 'attention' | 'active' | 'pending' | 'healthy';

export const TARGET_SITUATIONS: { value: TargetSituation; label: string }[] = [
  { value: 'attention', label: 'Precisam de atenção' },
  { value: 'active', label: 'Em andamento' },
  { value: 'pending', label: 'Sem revisão concluída' },
  { value: 'healthy', label: 'Íntegros' },
];

export function targetSituation(target: Pick<ReviewTarget, 'lastReview'>): TargetSituation {
  const status = target.lastReview?.status;
  if (status === 'QUEUED' || status === 'RUNNING') return 'active';
  if (status === 'NAO_INTEGRO' || status === 'ERROR') return 'attention';
  if (status === 'INTEGRO') return 'healthy';
  return 'pending';
}
