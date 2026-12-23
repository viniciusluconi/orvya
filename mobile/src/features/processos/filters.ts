import {
  INSTANCE_LABEL,
  LAST_MOVEMENT_KIND_LABEL,
  matterFiltersSchema,
  MATTER_TYPE_LABEL,
  MONITOR_STATUS_LABEL,
  type MatterFilters,
} from '@orvya/shared';
import { addDaysIso, date } from '@/lib/format';

export type { MatterFilters };

/** Lista sem filtros, como abre no web: só os processos ativos. */
export const NO_FILTERS: MatterFilters = {
  status: 'ACTIVE',
  lastMovement: null,
  responsibleIds: [],
  unassigned: null,
  clientIds: [],
  teamId: null,
  type: 'ALL',
  important: null,
  monitorStatus: [],
  instances: [],
  tagIds: [],
  q: null,
};

export const STATUS_LABEL: Record<MatterFilters['status'], string> = {
  ACTIVE: 'Ativos',
  CLOSED: 'Encerrados',
  ALL: 'Todos',
};

export const MONITOR_LABEL: Record<keyof typeof MONITOR_STATUS_LABEL, string> = {
  ...MONITOR_STATUS_LABEL,
  FAILED: 'Com falha na atualização',
};

/** Ordem da lista, no formato da API. A lista do web oferece só o título e o último andamento. */
export const SORTS = [
  { value: 'lastMovementAt:desc', label: 'Últ. andamento · Decrescente' },
  { value: 'lastMovementAt:asc', label: 'Últ. andamento · Crescente' },
  { value: 'distributedAt:desc', label: 'Distribuição · Decrescente' },
  { value: 'distributedAt:asc', label: 'Distribuição · Crescente' },
  { value: 'createdAt:desc', label: 'Cadastro · Decrescente' },
  { value: 'createdAt:asc', label: 'Cadastro · Crescente' },
  { value: 'title:asc', label: 'Título · Crescente' },
  { value: 'title:desc', label: 'Título · Decrescente' },
] as const;
export type MatterSort = (typeof SORTS)[number]['value'];

/** Filtros no formato do web (o JSON do parâmetro `filters`). Um texto que não serve vale como lista sem filtros. */
export function parseFilters(json: string | undefined): MatterFilters {
  if (!json) return NO_FILTERS;
  try {
    const parsed = matterFiltersSchema.safeParse({ ...NO_FILTERS, ...JSON.parse(json) });
    if (parsed.success) return { ...NO_FILTERS, ...parsed.data };
  } catch {
    // Endereço cortado ou alterado: a lista abre sem filtros.
  }
  return NO_FILTERS;
}

/** Filtros e ordem de uma visão, que guarda os parâmetros do endereço do web. */
export function parseView(params: Record<string, string>): { filters: MatterFilters; sort: MatterSort } {
  const filters = parseFilters(params.filters);
  return {
    filters: {
      ...filters,
      clientIds: params.clientId ? [params.clientId] : filters.clientIds,
      q: params.q?.trim() || null,
    },
    sort: SORTS.find((sort) => sort.value === params.sort)?.value ?? SORTS[0].value,
  };
}

/** Atalhos de período: do dia, `days` dias atrás, até hoje. */
export const PERIODS = [
  { label: 'Hoje', days: 0 },
  { label: '7 dias', days: 7 },
  { label: '30 dias', days: 30 },
  { label: '60 dias', days: 60 },
  { label: '90 dias', days: 90 },
];

export const periodOf = (days: number, today: string) => ({ from: addDaysIso(today, -days), to: today });

/** Um período sem datas não filtra nada, a não ser em "Sem movimento": aí são os que nunca tiveram andamento. */
export const settlePeriod = (filters: MatterFilters): MatterFilters => {
  const period = filters.lastMovement;
  const empty = period && !period.from && !period.to && period.kind !== 'NO_MOVEMENT';
  return empty ? { ...filters, lastMovement: null } : filters;
};

export interface FilterNames {
  person: (id: string) => string;
  contact: (id: string) => string;
  team: (id: string) => string;
  tag: (id: string) => string;
}

export interface FilterLabel {
  key: string;
  label: string;
  /** O que muda nos filtros ao remover este. */
  without: Partial<MatterFilters>;
}

/** Filtros aplicados, com os textos do web. A situação fica de fora: ela tem botão próprio. */
export function filterLabels(filters: MatterFilters, names: FilterNames): FilterLabel[] {
  const labels: FilterLabel[] = [];
  const add = (key: string, label: string, without: Partial<MatterFilters>) =>
    labels.push({ key, label: label.trim(), without });
  const period = filters.lastMovement;
  if (period) {
    const day = (value?: string | null) => (value ? date(value) : '…');
    const range = period.from || period.to ? `${day(period.from)} a ${day(period.to)}` : '';
    add('period', `${LAST_MOVEMENT_KIND_LABEL[period.kind]} ${range}`, { lastMovement: null });
  }
  if (filters.unassigned) add('unassigned', 'Sem responsável', { unassigned: null });
  for (const id of filters.responsibleIds)
    add(`person-${id}`, `Responsável ${names.person(id)}`, {
      responsibleIds: filters.responsibleIds.filter((other) => other !== id),
    });
  for (const id of filters.clientIds)
    add(`contact-${id}`, `Contato ${names.contact(id)}`, {
      clientIds: filters.clientIds.filter((other) => other !== id),
    });
  if (filters.teamId) add('team', `Equipe ${names.team(filters.teamId)}`, { teamId: null });
  if (filters.type !== 'ALL') add('type', MATTER_TYPE_LABEL[filters.type], { type: 'ALL' });
  if (filters.important) add('important', 'Importantes', { important: null });
  for (const status of filters.monitorStatus)
    add(`monitor-${status}`, MONITOR_LABEL[status], {
      monitorStatus: filters.monitorStatus.filter((other) => other !== status),
    });
  for (const id of filters.tagIds)
    add(`tag-${id}`, `Etiqueta ${names.tag(id)}`, { tagIds: filters.tagIds.filter((other) => other !== id) });
  for (const instance of filters.instances)
    add(`instance-${instance}`, `Grau ${INSTANCE_LABEL[instance]}`, {
      instances: filters.instances.filter((other) => other !== instance),
    });
  return labels;
}
