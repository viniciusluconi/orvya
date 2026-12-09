// Tipos do Captain no Super Admin (respostas de /superadmin/captain/*).

export interface CaptainSettingsView {
  /** De onde vem a chave em uso: salva no painel, do servidor (ANTHROPIC_API_KEY) ou nenhuma. */
  keySource: 'settings' | 'env' | null;
  keyLast4: string | null;
  ready: boolean;
  /** Última recusa da chave, quando houve. */
  lastError: string | null;
  lastErrorAt: string | null;
}

export interface OfficePolicyView {
  enabled: boolean;
  model: string;
  models: string[];
  /** Inteligência (effort) do modelo: low, medium, high, xhigh ou max. */
  effort: string;
  efforts: string[];
  extraActionCents: number;
  defaultIncludedActions: number;
  /** Tetos da base de conhecimento nos planos sem número próprio. */
  defaultDocuments: number;
  defaultAssistants: number;
  plans: {
    id: string;
    code: string;
    name: string;
    isActive: boolean;
    enabled: boolean;
    includedActions: number;
    documents: number;
    assistants: number;
  }[];
}

export const POLICY_KEY = ['sa', 'captain', 'offices', 'policy'] as const;

export const SETTINGS_KEY = ['sa', 'captain', 'settings'] as const;

export const MODEL_LABEL: Record<string, string> = {
  'claude-opus-5-5': 'Claude Opus 5.5',
  'claude-sonnet-5-5': 'Claude Sonnet 5.5',
  'claude-haiku-5-5': 'Claude Haiku 5.5',
  'claude-fable-5-2': 'Claude Fable 5.2',
};

/** Nomes da inteligência (effort) do modelo, do mais rápido ao mais cuidadoso. */
export const EFFORT_LABEL: Record<string, string> = {
  low: 'Baixa (mais rápida)',
  medium: 'Média (padrão)',
  high: 'Alta',
  xhigh: 'Muito alta',
  max: 'Máxima (mais lenta)',
};
