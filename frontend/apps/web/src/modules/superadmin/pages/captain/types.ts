// Tipos do Assistente no Super Admin (respostas de /superadmin/captain/*).

export interface CaptainSettingsView {
  /** De onde vem a chave em uso: salva no painel, do servidor (ANTHROPIC_API_KEY) ou nenhuma. */
  keySource: 'settings' | 'env' | null;
  keyLast4: string | null;
  ready: boolean;
  /** Última recusa da chave, quando houve. */
  lastError: string | null;
  lastErrorAt: string | null;
  /** Conexão pela assinatura do Claude (Claude Code CLI), para um escritório ou todos. Versões anteriores não a devolvem. */
  subscription?: CaptainSubscriptionView;
}

/** Valor enviado em `subscriptionTenantId` quando a assinatura vale para todos os escritórios. */
export const ALL_OFFICES = '*';

export interface CaptainSubscriptionView {
  configured: boolean;
  tokenLast4: string | null;
  /** O escritório que responde pela assinatura; os demais seguem na chave de API. Nulo quando vale para todos. */
  tenantId: string | null;
  tenantName: string | null;
  /** A assinatura vale para todos os escritórios. Versões anteriores não devolvem. */
  allOffices?: boolean;
  /** Escritórios de quem está no Super Admin: as opções além de todos os escritórios. */
  offices: { id: string; name: string }[];
  lastError: string | null;
  lastErrorAt: string | null;
}

export type RouteName = 'standard' | 'strong' | 'light' | 'publications' | 'fallback';

/** Modelo e inteligência de uma rota; `effort` nulo usa o padrão do modelo. */
export interface RouteConfig {
  model: string;
  effort: string | null;
}

export interface ModelPrice {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}

export interface CreditConfig {
  /** Valor interno de 1 crédito, em centavos de real. */
  valueCents: number;
  /** Margem de segurança sobre o custo real, em %. */
  marginPct: number;
  /** Câmbio: reais por dólar. */
  usdBrl: number;
  /** Mínimo cobrado por pergunta, em créditos. */
  minPerQuestion: number;
}

export interface OfficePolicyView {
  enabled: boolean;
  models: string[];
  /** Nome de cada modelo ("Claude Opus 5.6"). Os quatro campos abaixo faltam em servidores anteriores à busca de modelos. */
  modelNames?: Record<string, string>;
  /** Modelos novos com o preço herdado da família, à espera de alguém conferir. */
  estimatedPrices?: string[];
  /** O que cada conexão oferecia na última busca ("Atualizar modelos"). */
  modelSources?: Partial<Record<ModelSource, { at: string; models: string[] }>>;
  /** Inteligência (effort) do modelo: low, medium, high, xhigh ou max. */
  efforts: string[];
  /** A Reserva desligada vem nula. */
  routes: Record<Exclude<RouteName, 'fallback'>, RouteConfig> & { fallback: RouteConfig | null };
  /** Dólares por milhão de tokens, por modelo. */
  prices: Record<string, ModelPrice>;
  credit: CreditConfig;
  /** Créditos por mês nos planos sem número próprio. */
  defaultCredits: number;
  /** Tetos da base de conhecimento nos planos sem número próprio. */
  defaultDocuments: number;
  defaultAssistants: number;
  plans: {
    id: string;
    code: string;
    name: string;
    isActive: boolean;
    enabled: boolean;
    credits: number;
    documents: number;
    assistants: number;
  }[];
}

export const ROUTE_LABEL: Record<RouteName, string> = {
  standard: 'Padrão',
  strong: 'Forte',
  light: 'Leve',
  publications: 'Publicações',
  fallback: 'Reserva',
};

export type ModelSource = 'api' | 'subscription';

/** Resposta do botão "Atualizar modelos". */
export interface ModelRefresh {
  policy: OfficePolicyView;
  refresh: { added: string[] } & Record<ModelSource, { ok: boolean; message: string | null }>;
}

/** O que cada rota responde, para a tela. */
export const ROUTE_HINT: Record<RouteName, string> = {
  standard: 'As perguntas do dia a dia, quando a checagem do Leve diz que ele dá conta.',
  strong: 'Análise profunda, minutas, audiências, resumos de processo, peças e, na dúvida, o resto.',
  light: 'Tarefas curtas: o título da conversa e a checagem que escolhe entre Padrão e Forte.',
  publications:
    'Só a análise automática das publicações que chegam. Enquanto não for salva, segue o modelo da Padrão.',
  fallback: 'Responde no lugar do Forte quando ele falha antes de mandar qualquer texto.',
};

export const PRICE_LABEL: Record<keyof ModelPrice, string> = {
  input: 'Entrada',
  output: 'Saída',
  cacheWrite: 'Gravação no cache',
  cacheRead: 'Leitura do cache',
};

export const POLICY_KEY = ['sa', 'captain', 'offices', 'policy'] as const;

export const SETTINGS_KEY = ['sa', 'captain', 'settings'] as const;

export const MODEL_LABEL: Record<string, string> = {
  'claude-opus-5-6': 'Claude Opus 5.6',
  'claude-sonnet-5-6': 'Claude Sonnet 5.6',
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
