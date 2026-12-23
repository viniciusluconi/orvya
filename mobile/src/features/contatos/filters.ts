import { CONTACT_NOTIFICATION_TYPE_LABEL } from '@orvya/shared';
import type { ViewChoice } from '@/features/visoes/ViewTabs';
import type { Query } from '@/lib/api';

/** Filtros da lista, com os nomes e os valores do web: as visões salvas guardam estes mesmos parâmetros. */
export interface ContactFilters {
  q: string;
  isClient: string | null;
  notifications: string | null;
  notificationType: string | null;
  tagIds: string[];
  /** Cadastrados por mim: vem da visão "Meus contatos". */
  mine: boolean;
}

export const NO_FILTERS: ContactFilters = {
  q: '',
  isClient: null,
  notifications: null,
  notificationType: null,
  tagIds: [],
  mine: false,
};

export const CLIENT_OPTIONS = [
  { value: 'true', label: 'Cliente' },
  { value: 'false', label: 'Contato' },
];
export const NOTIFICATION_OPTIONS = [
  { value: 'WITH', label: 'Com notificação' },
  { value: 'WITHOUT', label: 'Sem notificação' },
];
export const NOTIFICATION_TYPE_OPTIONS = Object.entries(CONTACT_NOTIFICATION_TYPE_LABEL).map(
  ([value, label]) => ({ value, label }),
);

export const DEFAULT_VIEWS: ViewChoice[] = [
  { id: 'all', name: 'Todos os contatos', icon: 'address-book', params: {} },
  { id: 'mine', name: 'Meus contatos', icon: 'user-check', params: { mine: 'true' } },
];

/** Filtros de uma visão, no lugar de todos os que estavam em vigor. */
export const filtersOf = (params: Record<string, string>): ContactFilters => ({
  q: params.q ?? '',
  isClient: params.isClient || null,
  notifications: params.notifications || null,
  notificationType: params.notificationType || null,
  tagIds: params.tagIds?.split(',').filter(Boolean) ?? [],
  mine: params.mine === 'true',
});

export const queryOf = ({ mine, ...filters }: ContactFilters): Query => ({ ...filters, mine: mine || null });

/** Filtros aplicados, com os textos do web, e o que muda ao tirar cada um. */
export function filterLabels(filters: ContactFilters, tagName: (id: string) => string) {
  const label = (options: { value: string; label: string }[], value: string) =>
    options.find((option) => option.value === value)?.label ?? value;
  const labels: { key: string; label: string; without: Partial<ContactFilters> }[] = [];
  if (filters.isClient)
    labels.push({
      key: 'isClient',
      label: `Tipo: ${label(CLIENT_OPTIONS, filters.isClient)}`,
      without: { isClient: null },
    });
  if (filters.notifications)
    labels.push({
      key: 'notifications',
      label: `Notificações: ${label(NOTIFICATION_OPTIONS, filters.notifications)}`,
      without: { notifications: null },
    });
  if (filters.notificationType)
    labels.push({
      key: 'notificationType',
      label: `Tipo de notificação: ${label(NOTIFICATION_TYPE_OPTIONS, filters.notificationType)}`,
      without: { notificationType: null },
    });
  if (filters.tagIds.length)
    labels.push({
      key: 'tagIds',
      label: `Etiquetas: ${filters.tagIds.map(tagName).filter(Boolean).join(', ')}`,
      without: { tagIds: [] },
    });
  return labels;
}
