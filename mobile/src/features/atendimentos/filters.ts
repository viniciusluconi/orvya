import type { LookupItem } from '@/components/Select';
import type { Query } from '@/lib/api';
import { date } from '@/lib/format';
import { WAITING_ON_LABEL, type WaitingOn } from './types';

// Filtros da lista de atendimentos, com os nomes e os valores do web (as visões salvas guardam os mesmos parâmetros).

type Status = 'ACTIVE' | 'CLOSED' | 'ALL';
/** `ANY` não filtra; `NONE` são os ativos sem espera marcada. */
type Waiting = 'ANY' | WaitingOn | 'NONE';

export interface ConsultationFilters {
  q: string;
  status: Status;
  waitingOn: Waiting;
  from: string | null;
  to: string | null;
  client: LookupItem | null;
  tagIds: string[];
  /** Só os atendimentos de que a pessoa é responsável (visão "Meus atendimentos"). */
  mine: boolean;
}

export const NO_FILTERS: ConsultationFilters = {
  q: '',
  status: 'ACTIVE',
  waitingOn: 'ANY',
  from: null,
  to: null,
  client: null,
  tagIds: [],
  mine: false,
};

export const STATUS_OPTIONS: { value: Status; label: string }[] = [
  { value: 'ACTIVE', label: 'Ativos' },
  { value: 'CLOSED', label: 'Encerrados' },
  { value: 'ALL', label: 'Todos' },
];

export const WAITING_OPTIONS: { value: Waiting; label: string }[] = [
  { value: 'ANY', label: 'Todos' },
  { value: 'CLIENT', label: WAITING_ON_LABEL.CLIENT },
  { value: 'OFFICE', label: WAITING_ON_LABEL.OFFICE },
  { value: 'NONE', label: 'Sem espera' },
];

export const queryOf = (filters: ConsultationFilters): Query => ({
  q: filters.q,
  status: filters.status,
  waitingOn: filters.waitingOn === 'ANY' ? null : filters.waitingOn,
  from: filters.from,
  to: filters.to,
  clientId: filters.client?.id,
  tagIds: filters.tagIds.join(','),
  mine: filters.mine || null,
});

const oneOf = <T extends string>(options: { value: T }[], value: string | undefined, fallback: T) =>
  options.find((option) => option.value === value)?.value ?? fallback;

/** Filtros de uma visão. O que ela não diz volta ao padrão, e um valor desconhecido também. */
export const filtersOfView = (params: Record<string, string>): ConsultationFilters => ({
  q: params.q ?? '',
  status: oneOf(STATUS_OPTIONS, params.status, 'ACTIVE'),
  waitingOn: oneOf(WAITING_OPTIONS, params.waitingOn, 'ANY'),
  from: params.from || null,
  to: params.to || null,
  client: params.clientId ? { id: params.clientId, label: params.clientName ?? '' } : null,
  tagIds: params.tagIds ? params.tagIds.split(',').filter(Boolean) : [],
  mine: params.mine === 'true',
});

export interface AppliedLabel {
  key: string;
  label: string;
  /** Os filtros sem este. */
  without: Partial<ConsultationFilters>;
}

/** Filtros em vigor, um por etiqueta. A situação padrão (Ativos) também restringe a lista: tirá-la mostra todos. */
export function appliedLabels(filters: ConsultationFilters, tagName: (id: string) => string): AppliedLabel[] {
  const { status, from, to, client, waitingOn, tagIds } = filters;
  const labels: AppliedLabel[] = [];
  if (status !== 'ALL')
    labels.push({
      key: 'status',
      label: `Situação: ${STATUS_OPTIONS.find((option) => option.value === status)?.label}`,
      without: { status: 'ALL' },
    });
  if (from || to)
    labels.push({
      key: 'period',
      label: `Criados ${from && to ? `de ${date(from)} a ${date(to)}` : from ? `a partir de ${date(from)}` : `até ${date(to)}`}`,
      without: { from: null, to: null },
    });
  if (client) labels.push({ key: 'client', label: `Cliente: ${client.label}`, without: { client: null } });
  if (waitingOn !== 'ANY')
    labels.push({
      key: 'waiting',
      label: WAITING_OPTIONS.find((option) => option.value === waitingOn)?.label ?? '',
      without: { waitingOn: 'ANY' },
    });
  for (const id of tagIds)
    labels.push({
      key: `tag-${id}`,
      label: `Etiqueta: ${tagName(id)}`,
      without: { tagIds: tagIds.filter((other) => other !== id) },
    });
  return labels;
}

/** Quantidade ao lado de "Filtrar": as etiquetas contam como um filtro só, como no web. */
export const filterCount = (labels: AppliedLabel[]) =>
  new Set(labels.map(({ key }) => (key.startsWith('tag-') ? 'tags' : key))).size;

/** Há alguma restrição além do que a lista mostra ao abrir? */
export const isFiltering = (filters: ConsultationFilters) =>
  JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);
