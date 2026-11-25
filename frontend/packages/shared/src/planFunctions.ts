/**
 * Funções que cada plano pode incluir (Super Admin › Planos), com os mesmos nomes do catálogo de Funcionalidades
 * (backend: `FeatureCatalogService::CATALOG` e `Core\Services\FeatureAccess`). A marcação fica em `Plan.features`.
 *
 * - `module`: módulo com chave global (Funcionalidades). A exceção do escritório decide quando existe; sem ela, a chave
 *   global vale como interruptor geral e o plano pode tirar o módulo dos escritórios dele (marcação `false`).
 * - `entitlement`: direito do próprio plano (sem chave global); sem marcação, vale `defaultIncluded`.
 *
 * Ficam de fora o onboarding (dicas, não é função vendida) e as chaves que o aplicativo não consulta hoje (portal do
 * cliente e faturamento); as marcações delas que já existirem no plano são preservadas ao salvar.
 */
export type PlanFunctionKind = 'module' | 'entitlement';

export interface PlanFunction {
  key: string;
  label: string;
  description: string;
  kind: PlanFunctionKind;
  /** Sem marcação no plano, a função fica incluída? */
  defaultIncluded: boolean;
}

export interface PlanFunctionGroup {
  key: string;
  label: string;
  functions: PlanFunction[];
}

export const PLAN_FUNCTION_GROUPS: PlanFunctionGroup[] = [
  {
    key: 'lawsuits',
    label: 'Processos e publicações',
    functions: [
      { key: 'lawsuitSearch', label: 'Busca automática de processos', description: 'Busca e monitoramento automático pela API de buscas judiciais.', kind: 'module', defaultIncluded: true },
      { key: 'publications', label: 'Publicações', description: 'Recebimento e tratamento de publicações (DJEN e lista diária).', kind: 'module', defaultIncluded: true },
    ],
  },
  {
    key: 'routine',
    label: 'Rotina e atendimento',
    functions: [
      { key: 'kanban', label: 'CRM (kanban)', description: 'Quadros de oportunidades e atendimentos.', kind: 'module', defaultIncluded: true },
      { key: 'workflows', label: 'Workflows', description: 'Atividades encadeadas aplicadas a processos e publicações.', kind: 'module', defaultIncluded: true },
    ],
  },
  {
    key: 'calculations',
    label: 'Cálculos',
    functions: [
      { key: 'calculations', label: 'Cálculos jurídicos', description: 'Atualização de valores com índices econômicos.', kind: 'entitlement', defaultIncluded: true },
      { key: 'documents', label: 'Documentos dos cálculos', description: 'Geração de documentos a partir dos cálculos.', kind: 'entitlement', defaultIncluded: true },
    ],
  },
  {
    key: 'finance',
    label: 'Financeiro',
    functions: [
      { key: 'financial', label: 'Financeiro completo', description: 'Fluxo de caixa, contas e relatórios além de lançamentos e honorários.', kind: 'entitlement', defaultIncluded: false },
    ],
  },
  {
    key: 'signature',
    label: 'Assinatura eletrônica',
    functions: [
      { key: 'odsign', label: 'ODSign', description: 'Envelopes para assinatura pela conta ODSign do escritório.', kind: 'module', defaultIncluded: true },
    ],
  },
  {
    key: 'ai',
    label: 'Inteligência artificial',
    functions: [
      { key: 'aiAnalysis', label: 'Análise com IA', description: 'Resumo e prazo sugerido das publicações, resumo do processo, explicação de andamentos, leitura e revisão de documentos, minutas e jurisprudência com fonte.', kind: 'module', defaultIncluded: true },
    ],
  },
];

export const PLAN_FUNCTIONS: PlanFunction[] = PLAN_FUNCTION_GROUPS.flatMap((group) => group.functions);

/** A função está incluída no plano? Marcação explícita ou, sem ela, o padrão da função. */
export function planIncludes(features: Record<string, boolean> | null | undefined, fn: Pick<PlanFunction, 'key' | 'defaultIncluded'>): boolean {
  const value = features?.[fn.key];
  return typeof value === 'boolean' ? value : fn.defaultIncluded;
}
