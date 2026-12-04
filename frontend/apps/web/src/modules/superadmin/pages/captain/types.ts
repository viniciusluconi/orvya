// Tipos do Amicus no Super Admin (respostas de /superadmin/captain/*).

export interface CaptainSync {
  status: 'synced' | 'pending' | 'failed';
  agentId: string | null;
  version: number | null;
  at: string | null;
  error: string | null;
}

export interface InboxRef {
  id: string;
  name: string;
  channel: 'WHATSAPP' | 'WEBSITE';
}

export interface AssistantSummary {
  id: string;
  name: string;
  description: string;
  model: string;
  documents: number;
  responses: number;
  pendingResponses: number;
  inboxes: InboxRef[];
  sync: CaptainSync;
  updatedAt: string;
}

export interface AssistantConfig {
  productName: string;
  featureFaq: boolean;
  featureMemory: boolean;
  featureContactAttributes: boolean;
  featureResolve: boolean;
  featureNotes: boolean;
  featureLabels: boolean;
  handoffMessage: string;
  resolutionMessage: string;
}

export interface AssistantDetail {
  id: string;
  name: string;
  description: string;
  model: string;
  config: AssistantConfig;
  responseGuidelines: string[];
  guardrails: string[];
  inboxes: InboxRef[];
  sync: CaptainSync;
  tools: { name: string; description: string }[];
}

export type EngineProvider = 'ANTHROPIC' | 'CHATGPT';

export interface CaptainSettingsView {
  enabled: boolean;
  configured: boolean;
  keySource: 'settings' | 'env' | null;
  keyLast4: string | null;
  /** Credencial da Anthropic: chave de API do Console ou token do Claude Code (`claude setup-token`). */
  keyKind: 'API_KEY' | 'CLAUDE_CODE' | null;
  codeTokenAvailable: boolean;
  /** Login pelo servidor (popup com o link); sem ele, o token/auth.json é colado. */
  serverLogin: boolean;
  /** ChatGPT do motor, pelo login do Codex CLI. */
  chatgpt: { connected: boolean; email: string | null; plan: string | null; connectedAt: string | null; codexAvailable: boolean };
  /** Conta do Amicus no app do escritório e conta do Atendimento. */
  officeProvider: EngineProvider;
  supportProvider: EngineProvider;
  ready: Record<EngineProvider, boolean>;
  environmentId: string | null;
  sessionBudgetCents: number;
  monthlyLimitCents: number;
  models: string[];
}

export interface CaptainDocumentRow {
  id: string;
  title: string;
  sourceUrl: string | null;
  status: 'ready' | 'processing' | 'failed';
  error: string | null;
  createdAt: string;
}

export interface CaptainResponseRow {
  id: string;
  question: string;
  answer: string;
  status: 'approved' | 'pending';
  documentId: string | null;
  conversationId: string | null;
  updatedAt: string;
}

export interface CaptainScenarioRow {
  id: string;
  title: string;
  description: string;
  instruction: string;
  enabled: boolean;
}

export interface ToolParam {
  name: string;
  type: 'string' | 'number' | 'boolean';
  description?: string;
  required?: boolean;
}

export interface CaptainToolRow {
  id: string;
  slug: string;
  title: string;
  description: string;
  endpointUrl: string;
  httpMethod: 'GET' | 'POST';
  authType: 'none' | 'bearer' | 'basic' | 'header';
  authHeader: string | null;
  hasSecret: boolean;
  params: ToolParam[];
  requestTemplate: string | null;
  enabled: boolean;
}

export interface CaptainMcpRow {
  id: string;
  name: string;
  url: string;
  hasToken: boolean;
  vaulted: boolean;
  enabled: boolean;
}

export interface CaptainUsage {
  month: string;
  assistants: { assistantId: string; name: string; conversations: number; playground: number; replies: number; handoffs: number; costCents: number; inputTokens: number; outputTokens: number }[];
  totals: { costCents: number; conversations: number; replies: number; handoffs: number; resolvedByCaptainRate: number | null };
  monthlyLimitCents: number;
}

export const MODEL_LABEL: Record<string, string> = {
  'claude-opus-5-5': 'Claude Opus 5.5',
  'claude-sonnet-5-5': 'Claude Sonnet 5.5',
  'claude-haiku-5-5': 'Claude Haiku 5.5',
  'claude-fable-5-2': 'Claude Fable 5.2',
};

export const usd = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'USD' });
