import { ALERT_CATEGORIES } from '@orvya/shared';
import type { TabItem } from '@/components/Tabs';
import { categoryLabel } from './presentation';
import type { AlertCounts } from './types';

export type AlertTab = 'IMPORTANT' | 'ALL' | (typeof ALERT_CATEGORIES)[number];
export type Reading = 'ALL' | 'UNREAD' | 'READ';

/** "Tudo" não existe na página do web, mas é o que o painel do sino mostra: sem ele, a linha lida sumiria da lista. */
export const READINGS: { value: Reading; label: string }[] = [
  { value: 'ALL', label: 'Tudo' },
  { value: 'UNREAD', label: 'Não lidas' },
  { value: 'READ', label: 'Lidas' },
];

export interface AlertFilter {
  important?: true;
  category?: string;
  unread?: true;
  read?: true;
}

/** Filtro da aba, também o alcance de "marcar todas". */
export const tabFilter = (tab: AlertTab): Pick<AlertFilter, 'important' | 'category'> =>
  tab === 'IMPORTANT' ? { important: true } : tab === 'ALL' ? {} : { category: tab };

export const readingFilter = (reading: Reading): Pick<AlertFilter, 'unread' | 'read'> =>
  reading === 'UNREAD' ? { unread: true } : reading === 'READ' ? { read: true } : {};

export const unreadOf = (tab: AlertTab, counts: AlertCounts | undefined): number =>
  (tab === 'ALL' ? counts?.unread : tab === 'IMPORTANT' ? counts?.important : counts?.byCategory?.[tab]) ?? 0;

/** Abas do web, com as não lidas de cada uma. Nada cria avisos de conexões hoje: a aba só aparece se houver algum. */
export function tabsOf(counts: AlertCounts | undefined, current: AlertTab): TabItem<AlertTab>[] {
  const categories = ALERT_CATEGORIES.filter(
    (category) => category !== 'INTEGRATION' || category === current || unreadOf(category, counts) > 0,
  );
  return [
    { value: 'IMPORTANT', label: 'Importantes', icon: 'star', count: unreadOf('IMPORTANT', counts) },
    { value: 'ALL', label: 'Todas', icon: 'bell', count: unreadOf('ALL', counts) },
    ...categories.map((category) => ({
      value: category,
      label: categoryLabel(category),
      count: unreadOf(category, counts),
    })),
  ];
}

const STATUS: Record<Reading, string> = { ALL: '', UNREAD: ' não lida', READ: ' lida' };

export function emptyTitle(tab: AlertTab, reading: Reading): string {
  if (tab === 'ALL') return reading === 'ALL' ? 'Tudo em dia' : `Nenhuma notificação${STATUS[reading]}`;
  return tab === 'IMPORTANT'
    ? `Nenhuma notificação importante${STATUS[reading]}`
    : `Nenhuma notificação${STATUS[reading]} nesta categoria`;
}
