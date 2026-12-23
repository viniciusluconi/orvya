/** Visão geral das integrações (GET /superadmin/integrations/overview). */
export type IntegrationKey =
  | 'asaas'
  | 'office-charges'
  | 'smtp'
  | 'storage'
  | 'google'
  | 'odsign'
  | 'ads-conversions'
  | 'fabrica-calculos'
  | 'courts'
  | 'indices'
  | 'github';

/** Integrações › Fábrica de Cálculos (GET /superadmin/integrations/fabrica-calculos). */
export interface FabricaCalculosConfig {
  source: 'env' | 'db' | null;
  enabled: boolean;
  active: boolean;
  keyMasked: string | null;
  baseUrl: string;
  lastTest: { ok: boolean; at: string; error?: string | null; detail?: string | null } | null;
  usage: { computed24h: number; failed24h: number; queued: number };
  limits: string;
}
export type IntegrationState = 'active' | 'error' | 'untested' | 'off' | 'env' | 'simulated' | 'partial';

export interface IntegrationSummary {
  key: IntegrationKey;
  name: string;
  description: string;
  state: IntegrationState;
  stateLabel: string;
  detail: string | null;
  source: 'db' | 'env' | 'default' | 'simulated' | 'office' | null;
  sourceLabel: string;
  lastTest: { ok: boolean; at: string; error?: string | null } | null;
  /** O teste de conexão existe para esta integração. */
  testable: boolean;
  /** Pode ser ligada e desligada no painel sem apagar a configuração. */
  toggle: { enabled: boolean } | null;
}

/** Tom do selo (`Badge`) de cada situação da integração. */
export const STATE_TONE: Record<IntegrationState, 'success' | 'danger' | 'warning' | 'neutral' | 'info'> = {
  active: 'success',
  error: 'danger',
  untested: 'warning',
  partial: 'warning',
  off: 'neutral',
  env: 'neutral',
  simulated: 'info',
};

/** Tarefa que o executor está rodando, em processo próprio: o executor segue ativo enquanto ela roda. */
export interface ExecutorTask {
  id: string;
  kind: string;
  startedAt: string;
}

export interface GitHubConfig {
  enabled: boolean;
  configured: boolean;
  tokenMasked: string | null;
  tokenSource: 'env' | 'db' | null;
  lastTest: { ok: boolean; at: string; error?: string | null } | null;
  repository: GitStatus | null;
  /** Executor do repositório (serviço reviewer): faz a leitura do repositório, o commit e o envio. */
  executor: { available: boolean; task?: ExecutorTask | null };
  /** A IA pode escrever a mensagem do commit (Anthropic conectada). Falta em servidores anteriores. */
  commitMessageAi?: boolean;
}

export interface GitStatus {
  checkedAt: string;
  isRepo: boolean;
  branch: string | null;
  remoteUrl: string | null;
  head: string | null;
  pending: number;
  files: string[];
  ahead: number | null;
  behind: number | null;
  problem: string | null;
  error: string | null;
}

export interface AdminTask<R = unknown> {
  id: string;
  kind: string;
  status: 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED';
  result: R | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}
