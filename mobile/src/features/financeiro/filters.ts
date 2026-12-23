import type { Direction, EntryStatus } from './entries';

/** Filtros dos Lançamentos: uma escolha em cada, somadas pelo servidor. */
export interface EntryFilters {
  q: string;
  accountId: string | null;
  categoryId: string | null;
  costCenterId: string | null;
  direction: Direction | null;
  status: EntryStatus | null;
}

export const NO_FILTERS: EntryFilters = {
  q: '',
  accountId: null,
  categoryId: null,
  costCenterId: null,
  direction: null,
  status: null,
};

export const DIRECTION_OPTIONS: { value: Direction; label: string }[] = [
  { value: 'IN', label: 'Entradas' },
  { value: 'OUT', label: 'Saídas' },
];

export const STATUS_OPTIONS: { value: EntryStatus; label: string }[] = [
  { value: 'pending', label: 'A receber / a pagar' },
  { value: 'overdue', label: 'Vencidas' },
  { value: 'settled', label: 'Recebidas / pagas' },
];
