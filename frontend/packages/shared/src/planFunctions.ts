export interface PlanFunction {
  key: string;
  label: string;
  description: string;
  requires?: string;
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
      { key: 'lawsuitSearch', label: 'Busca automática de processos', description: 'Busca e monitoramento automático pela API de buscas judiciais.' },
      { key: 'publications', label: 'Publicações', description: 'Recebimento e tratamento das publicações do DJEN.' },
    ],
  },
  {
    key: 'routine',
    label: 'Rotina e atendimento',
    functions: [
      { key: 'customerPortal', label: 'Portal do cliente', description: 'Acesso dos clientes aos processos, documentos e faturas do escritório.' },
      { key: 'reports', label: 'Relatórios', description: 'Consulta e exportação dos relatórios do escritório.' },
      { key: 'workflows', label: 'Workflows', description: 'Atividades encadeadas aplicadas a processos e publicações.' },
    ],
  },
  {
    key: 'calculations',
    label: 'Cálculos',
    functions: [
      { key: 'calculations', label: 'Cálculos jurídicos', description: 'Atualização de valores com índices econômicos.' },
      { key: 'rgpsCalculations', requires: 'calculations', label: 'Cálculos previdenciários', description: 'Utilidades e benefícios do RGPS na área de cálculos. Requer Cálculos jurídicos.' },
      { key: 'documents', requires: 'calculations', label: 'Documentos dos cálculos', description: 'Geração de documentos a partir dos cálculos. Requer Cálculos jurídicos.' },
    ],
  },
  {
    key: 'finance',
    label: 'Financeiro',
    functions: [
      { key: 'billing', label: 'Honorários e despesas', description: 'Cadastro e consulta de honorários e despesas do escritório.' },
      { key: 'financial', label: 'Financeiro completo', description: 'Faturas, fluxo de caixa e configuração de contas e categorias.' },
    ],
  },
  {
    key: 'signature',
    label: 'Assinatura eletrônica',
    functions: [
      { key: 'odsign', label: 'ODSign', description: 'Envelopes para assinatura pela conta ODSign do escritório.' },
    ],
  },
  {
    key: 'ai',
    label: 'Inteligência artificial',
    functions: [
      { key: 'aiAnalysis', label: 'Análise com IA', description: 'Resumo e prazo sugerido das publicações, resumo do processo, explicação de andamentos, leitura e revisão de documentos, minutas e jurisprudência com fonte.' },
      { key: 'aiCredits', requires: 'aiAnalysis', label: 'Créditos da análise com IA', description: 'Uso de franquias e pacotes de créditos nas análises. Requer Análise com IA.' },
      { key: 'aiAnalysisOpenAi', requires: 'aiAnalysis', label: 'Modelos da OpenAI', description: 'Uso da OpenAI nas tarefas de análise configuradas para esse provedor. Requer Análise com IA.' },
    ],
  },
];

export const PLAN_FUNCTIONS: PlanFunction[] = PLAN_FUNCTION_GROUPS.flatMap((group) => group.functions);

/** A função está incluída no plano? Marcação explícita ou, sem ela, o padrão da função. */
export function planIncludes(features: Record<string, boolean> | null | undefined, fn: Pick<PlanFunction, 'key' | 'requires'>): boolean {
  return features?.[fn.key] !== false && (!fn.requires || features?.[fn.requires] !== false);
}
