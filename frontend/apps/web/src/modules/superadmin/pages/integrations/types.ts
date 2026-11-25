/** Visão geral das integrações (GET /superadmin/integrations/overview). */
export type IntegrationKey = 'asaas' | 'office-charges' | 'smtp' | 'storage' | 'google' | 'whatsapp' | 'odsign' | 'ads-conversions' | 'fabrica-calculos' | 'courts' | 'indices' | 'anthropic' | 'ai-offices' | 'openai' | 'github';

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
  /** Chave da revisão por IA (integration.<chave>) ou nulo quando não é revisável. */
  reviewKey: string | null;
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

export interface AnthropicConfig {
  enabled: boolean;
  configured: boolean;
  mode: 'api' | 'claude_code';
  model: string;
  effort: string;
  apiKeyMasked: string | null;
  oauthTokenMasked: string | null;
  apiKeySource: 'env' | 'db' | null;
  oauthTokenSource: 'env' | 'db' | null;
  models: { id: string; label: string; efforts: string[]; fallback: boolean }[];
  efforts: { id: string; label: string }[];
  modes: { id: 'api' | 'claude_code'; label: string; description: string }[];
  lastTest: { ok: boolean; at: string; error?: string | null; detail?: string | null } | null;
  executor: { available: boolean; claudeCli: string | null; checkedAt: string | null; task?: ExecutorTask | null };
}

/** Último teste de uma conexão de IA (com o detalhe do que respondeu, quando passou). */
export interface AiTest { ok: boolean; at: string; error?: string | null; detail?: string | null }

/** Login por código de dispositivo em andamento: aguardando o executor, esperando o código no ChatGPT ou com falha. */
export interface CodexLogin {
  taskId: string;
  status: 'starting' | 'waiting' | 'failed';
  url: string | null;
  code: string | null;
  expiresAt: string | null;
  error: string | null;
}

/** Integrações › OpenAI (GET /superadmin/integrations/openai): a chave de API e a assinatura do ChatGPT (Codex CLI). */
export interface OpenAiConfig {
  enabled: boolean;
  configured: boolean;
  /** O Codex CLI roda no executor de revisões: só existe com as revisões ligadas (fora da produção). */
  reviewsEnabled: boolean;
  api: { configured: boolean; keyMasked: string | null; keySource: 'env' | 'db' | null; lastTest: AiTest | null };
  codex: {
    connected: boolean;
    account: { email: string | null; plan: string | null; accountId: string | null } | null;
    connectedAt: string | null;
    refreshedAt: string | null;
    login: CodexLogin | null;
    lastTest: AiTest | null;
  };
  models: { id: string; label: string; efforts: string[]; api: boolean; codex: boolean }[];
  efforts: { id: string; label: string }[];
  modelsCheckedAt: string;
  executor: { available: boolean; codexCli: string | null; checkedAt: string | null; task?: ExecutorTask | null };
}

/** Tarefa que o executor está rodando, em processo próprio: o executor segue ativo enquanto ela roda. */
export interface ExecutorTask { id: string; kind: string; startedAt: string }

export interface GitHubConfig {
  enabled: boolean;
  configured: boolean;
  tokenMasked: string | null;
  tokenSource: 'env' | 'db' | null;
  lastTest: { ok: boolean; at: string; error?: string | null } | null;
  repository: GitStatus | null;
  /** Executor de revisões (serviço reviewer): faz a leitura do repositório, o commit e o envio. */
  executor: { available: boolean; task?: ExecutorTask | null };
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

/** Integrações › IA dos escritórios (GET /superadmin/ai-analysis). */
export type AiAnalysisTask = 'PUBLICATION' | 'MATTER_SUMMARY' | 'MOVEMENT_CLIENT' | 'DOCUMENT' | 'DRAFT' | 'DOCUMENT_REVIEW' | 'CASE_LAW';

export interface AiAnalysisAdminSettings {
  enabled: boolean;
  tasks: Record<AiAnalysisTask, { model: string; effort: string }>;
  dailyBudgetUsd: number;
  officeDailyBudgetUsd: number;
  maxDocumentPages: number;
  maxDocumentMb: number;
}

export type AiProvider = 'anthropic' | 'openai';

export interface AiAnalysisAdminView {
  settings: AiAnalysisAdminSettings;
  status: {
    enabled: boolean;
    ready: boolean;
    issues: string[];
    paused: boolean;
    active: boolean;
    dailyBudgetUsd: number;
    spentToday: number;
    /** Avisos que não impedem a análise (tarefas da OpenAI que hoje usam o Claude Opus 5.5). */
    warnings: string[];
    /** Integração OpenAI pronta, liberação da chave `aiAnalysisOpenAi` e tarefas gravadas com a OpenAI. */
    openai: { usable: boolean; feature: 'all' | 'some' | 'none' | 'missing'; tasks: AiAnalysisTask[] };
  };
  stats: {
    days: number;
    today: number;
    count: number;
    failed: number;
    cost: number;
    costPerAnalysis: number | null;
    tasks: { kind: AiAnalysisTask; label: string; count: number; failed: number; cost: number; up: number; down: number }[];
    models: { model: string; count: number; cost: number }[];
    offices: { tenantId: string; name: string; count: number; cost: number }[];
    pricesCheckedAt: string;
  };
  tasks: { key: AiAnalysisTask; label: string; description: string; defaultEffort: string }[];
  providers: { id: AiProvider; label: string; defaultModel: string }[];
  models: { id: string; label: string; efforts: string[]; provider: AiProvider }[];
  efforts: { id: string; label: string }[];
  defaultModel: string;
  limits: { maxPages: number; maxMb: number };
  integrationMode: 'api' | 'claude_code';
}

/** Super Admin › Integrações › IA dos escritórios › Créditos (GET /superadmin/ai-credits). */
export interface AiCreditsAdminView {
  settings: {
    costs: Record<AiAnalysisTask, { base: number; perStep: number; pageStep: number; includedPages: number }>;
    plans: Record<string, number>;
    offices: Record<string, number>;
    trialCredits: number;
    packs: { id: string; credits: number; price: string; active: boolean }[];
    packValidityMonths: number;
    packDueDays: number;
  };
  costs: { kind: AiAnalysisTask; label: string; base: number; perStep: number; pageStep: number; includedPages: number }[];
  plans: { code: string; name: string; isPublic: boolean; monthly: number }[];
  offices: { tenantId: string; name: string; monthly: number }[];
  stats: {
    days: number;
    debited: number;
    refunded: number;
    tasks: { kind: AiAnalysisTask; label: string; count: number; credits: number; cost: number; costPerCredit: number | null; p90Cost: number | null; maxCost: number | null }[];
    packsSold: number;
    packsRevenue: string | null;
  };
  pageKinds: AiAnalysisTask[];
  featureGlobal: boolean;
}

/** Créditos de um escritório no Super Admin (GET /superadmin/ai-credits/offices/:tenantId). */
export interface AiCreditsOfficeView {
  tenant: { id: string; name: string; status: string; planCode: string | null; planName: string | null };
  active: boolean;
  balance: number;
  monthly: number;
  monthlyOverride: number | null;
  movements: { id: string; kind: string; amount: number; balanceAfter: number; source: string | null; analysisKind: string | null; note: string | null; userName: string | null; createdAt: string }[];
}
