/** Respostas de GET /dashboards/… Registros (RECORD) nunca entram nas contas. */

export type ChartType = 'DEADLINE' | 'HEARING' | 'EVENT' | 'TASK';

export type TypeTotals = Record<ChartType | 'total', number>;

/** Uma pessoa ou, com a chave `team:<id>`, uma equipe. */
export interface PersonTotals extends TypeTotals {
  userId: string;
  name: string;
}

export interface PersonCount {
  userId: string;
  name: string;
  count: number;
}

interface PeriodCount {
  key: string;
  /** "22/12" (segunda-feira da semana) ou "dez/26". */
  label: string;
  count: number;
}

export interface Overview {
  overdue: { totals: TypeTotals; byResponsible: PersonTotals[] };
  movement: {
    active: number;
    withMovement: number;
    withoutMovement: number;
    /** Sempre as últimas 12 semanas e os últimos 12 meses, seja qual for o período. */
    weekly: PeriodCount[];
    monthly: PeriodCount[];
  };
  matters: {
    /** Ativos ao fim de cada um dos três últimos meses, com a variação percentual sobre o anterior. */
    months: (PeriodCount & { variation: number })[];
    lawsuits: number;
    cases: number;
  };
}

export interface Strategic {
  period: { label: string };
  /** `insufficient`: há menos de três responsáveis com processos ativos. */
  movementByResponsible: { insufficient: boolean; items: PersonCount[] };
  toDoByResponsible: { totals: TypeTotals; items: PersonTotals[] };
  activeMattersByResponsible: { total: number; items: (PersonCount & { pct: number })[] };
  doneByResponsible: { totals: TypeTotals; items: PersonTotals[] };
  mattersCreatedClosed: { key: string; label: string; created: number; closed: number }[];
}

export interface Personal {
  months: (TypeTotals & { key: string; label: string })[];
  totals: TypeTotals;
}

export interface Analysis {
  period: { label: string };
  toDo: { totals: TypeTotals; byResponsible: PersonTotals[] };
  done: { totals: TypeTotals; byResponsible: PersonTotals[] };
}

export type MetricKey =
  | 'activitiesDone'
  | 'deadlinesDone'
  | 'activitiesCreated'
  | 'mattersCreated'
  | 'mattersClosed'
  | 'movements'
  | 'consultationsCreated';

export interface Comparison {
  period: { from: string; to: string; days: number };
  previous: { from: string; to: string };
  /** `variation` é nula quando o período anterior não tem base para comparar. */
  metrics: { key: MetricKey; label: string; current: number; previous: number; variation: number | null }[];
  /** `key` vazia é "Sem responsável". */
  rows: { key: string; name: string; values: Record<MetricKey, { current: number; previous: number }> }[];
}
