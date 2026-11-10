// Enums de domínio e rótulos pt-BR usados por api e web.

/** Tipos agendáveis (agenda, kanban, workflows, publicações). O Registro fica de fora: só existe na aba Atividades do processo. */
export const ACTIVITY_TYPES = ['TASK', 'EVENT', 'DEADLINE', 'HEARING'] as const;
export type ScheduledActivityType = (typeof ACTIVITY_TYPES)[number];
/** Registro: texto livre, sem data de conclusão, alertas ou kanban — guarda quem inseriu e quando. */
export const RECORD_TYPE = 'RECORD' as const;
export const ALL_ACTIVITY_TYPES = [...ACTIVITY_TYPES, RECORD_TYPE] as const;
export type ActivityType = (typeof ALL_ACTIVITY_TYPES)[number];
export const ACTIVITY_TYPE_LABEL: Record<ActivityType, string> = {
  TASK: 'Tarefa',
  EVENT: 'Evento',
  DEADLINE: 'Prazo',
  HEARING: 'Audiência',
  RECORD: 'Registro',
};

export const ACTIVITY_STATUSES = ['OPEN', 'DONE', 'CANCELED'] as const;
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];
export const ACTIVITY_STATUS_LABEL: Record<ActivityStatus, string> = {
  OPEN: 'A concluir',
  DONE: 'Concluída',
  CANCELED: 'Cancelada',
};

/** Prioridade da atividade: 0 = sem prioridade (padrão), 1 = baixa, 2 = média, 3 = alta. */
export const PRIORITY_LABEL: Record<number, string> = { 0: 'Sem prioridade', 1: 'Baixa', 2: 'Média', 3: 'Alta' };
/** Níveis na ordem das listas de escolha: da mais alta para "sem prioridade". */
export const PRIORITY_LEVELS = [3, 2, 1, 0] as const;
export type PriorityLevel = (typeof PRIORITY_LEVELS)[number];

export const MODALITIES = ['PRESENCIAL', 'VIRTUAL', 'HIBRIDO', 'NAO_SE_APLICA'] as const;
export const MODALITY_LABEL: Record<(typeof MODALITIES)[number], string> = {
  PRESENCIAL: 'Presencial',
  VIRTUAL: 'Virtual',
  HIBRIDO: 'Híbrido',
  NAO_SE_APLICA: 'Não se aplica',
};

export const RECURRENCE_RULES = ['DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'YEARLY', 'BIWEEKLY', 'QUARTERLY', 'SEMIANNUAL'] as const;
export type RecurrenceRule = (typeof RECURRENCE_RULES)[number];
export const RECURRENCE_LABEL: Record<RecurrenceRule, string> = {
  DAILY: 'Todos os dias',
  WEEKDAYS: 'De segunda a sexta',
  WEEKLY: 'Toda semana',
  MONTHLY: 'Todo mês',
  YEARLY: 'Todo ano',
  BIWEEKLY: 'A cada 2 semanas',
  QUARTERLY: 'A cada 3 meses',
  SEMIANNUAL: 'A cada 6 meses',
};

export const ACCESS_PROFILES = ['COLLABORATOR', 'SUPERVISED_LAWYER', 'AUTONOMOUS_LAWYER', 'COORDINATOR'] as const;
export type AccessProfile = (typeof ACCESS_PROFILES)[number];
export const ACCESS_PROFILE_LABEL: Record<AccessProfile, string> = {
  COLLABORATOR: 'Colaborador',
  SUPERVISED_LAWYER: 'Advogado supervisionado',
  AUTONOMOUS_LAWYER: 'Advogado com autonomia',
  COORDINATOR: 'Coordenador',
};

export const MATTER_TYPE_LABEL = { LAWSUIT: 'Judicial', CASE: 'Extrajudicial' } as const;
export const MATTER_STATUS_LABEL = { ACTIVE: 'Ativo', CLOSED: 'Encerrado' } as const;
export const INSTANCES = ['FIRST', 'SECOND', 'SUPERIOR', 'SUPREME', 'OTHER'] as const;
export type Instance = (typeof INSTANCES)[number];
export const INSTANCE_LABEL: Record<Instance, string> = {
  FIRST: '1º Grau',
  SECOND: '2º Grau',
  SUPERIOR: 'Superior',
  SUPREME: 'Supremo',
  OTHER: 'Outra',
};
export const VISIBILITY_LABEL = { PUBLIC: 'Público', PRIVATE: 'Privado', TEAM: 'Equipe' } as const;

export const TENANT_STATUS_LABEL = {
  TRIAL: 'Trial',
  ACTIVE: 'Ativo',
  PAST_DUE: 'Inadimplente',
  SUSPENDED: 'Suspenso',
  CANCELED: 'Cancelado',
} as const;

export const ALERT_CATEGORIES = [
  'PUBLICATION',
  'MOVEMENT',
  'LAWSUIT',
  'TASK',
  'CALENDAR',
  'FINANCIAL',
  'CUSTOMER_PORTAL',
  'INTEGRATION',
  'OTHER',
] as const;
export type AlertCategory = (typeof ALERT_CATEGORIES)[number];
export const ALERT_CATEGORY_LABEL: Record<AlertCategory, string> = {
  PUBLICATION: 'Publicações',
  MOVEMENT: 'Andamentos',
  LAWSUIT: 'Processos',
  TASK: 'Tarefas',
  CALENDAR: 'Agenda',
  FINANCIAL: 'Financeiro',
  CUSTOMER_PORTAL: 'Portal do Cliente',
  INTEGRATION: 'Integração',
  OTHER: 'Outros',
};

export const DEMAND_RISK_LABEL: Record<number, string> = { 1: 'Provável', 2: 'Possível', 3: 'Remoto' };
export const DEMAND_CHARGE_TYPE_LABEL: Record<number, string> = { 1: 'Original', 2: 'Corrigido' };

export const UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN',
  'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
] as const;

export const USER_GENDERS = ['MALE', 'FEMALE'] as const;
export type UserGender = (typeof USER_GENDERS)[number];
