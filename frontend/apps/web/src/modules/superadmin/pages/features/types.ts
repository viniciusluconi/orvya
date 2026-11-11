/** Tipos do catálogo de funcionalidades (GET /superadmin/features). */
export type FeatureSource = 'tenant' | 'plan' | 'global' | 'default';

export const FEATURE_SOURCE_LABEL: Record<FeatureSource, string> = {
  tenant: 'Exceção do escritório',
  plan: 'Definida pelo plano',
  global: 'Padrão global',
  default: 'Padrão do aplicativo',
};

export interface CatalogFeature {
  key: string;
  label: string;
  description: string;
  /** Como a funcionalidade é decidida hoje (texto da regra). */
  rule: string;
  /** `flag`: chave com padrão global e exceções por escritório; `plan`: direito comercial do plano. */
  control: 'flag' | 'plan';
  /** Onde a decisão é aplicada: no servidor (bloqueia a API), só na interface, ou em lugar nenhum hoje. */
  enforcement: 'server' | 'interface' | 'none';
  enabledGlobal: boolean | null;
  plans: { code: string; name: string; included: boolean | null }[];
  overrides: { tenantId: string; tenantName: string; enabled: boolean }[];
  updatedAt: string | null;
  /** Módulo do catálogo de revisões ligado a esta funcionalidade. */
  reviewKey: string | null;
}

export interface UnknownFlag {
  key: string;
  description: string | null;
  enabledGlobal: boolean;
  overrides: number;
}

export interface FeatureCatalog {
  items: CatalogFeature[];
  unknown: UnknownFlag[];
  plansTotal: number;
}

export interface OfficeFeature {
  key: string;
  label: string;
  enabled: boolean;
  source: FeatureSource;
  planName: string | null;
  override: boolean | null;
  overridable: boolean;
}
