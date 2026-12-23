import { useQuery } from '@tanstack/react-query';
import { ENTRY_IN_KIND_LABEL, ENTRY_OUT_KIND_LABEL } from '@orvya/shared';
import type { BadgeTone } from '@/components/Badge';
import { api } from '@/lib/api';
import { endOfMonth, startOfMonth } from '@/lib/calendar';
import { plural } from '@/lib/format';
import type { CursorPage } from '@/lib/lists';
import { hasActiveCharge, isOpenCharge, isPaidByCharge, type ChargeFields } from './charges';
import { isNegative } from './money';

export type Direction = 'IN' | 'OUT';
export type EntryStatus = 'settled' | 'pending' | 'overdue';

export interface EntryAttachment {
  id: string;
  /** Posição na lista, usada para baixar. */
  index: number;
  name: string;
}

/** Item de GET /financial/entries. As datas são dias, à meia-noite em UTC. */
export interface Entry extends ChargeFields {
  id: string;
  direction: Direction;
  kind: string;
  settled: boolean;
  dueDate: string;
  settledAt: string | null;
  /** Vazio nas transferências e nas tarifas lançadas pelo próprio sistema. */
  counterpart: { id: string; name: string } | null;
  description: string;
  /** Sempre positivo: quem diz se entrou ou saiu é `direction`. */
  value: string;
  documentNumber: string | null;
  attachments: EntryAttachment[];
  categoryId: string;
  category: { id: string; name: string; color: string };
  costCenterId: string | null;
  costCenter: { id: string; name: string } | null;
  accountId: string;
  account: { id: string; name: string; chargeEnabled: boolean };
  matterId: string | null;
  /** Vazio também quando a pessoa não pode ver o processo; `matterId` continua preenchido. */
  matter: { id: string; title: string } | null;
  /** A série mensal ainda gera novas ocorrências. */
  recurringMonthly: boolean;
  recurrenceGroupId: string | null;
  billId: string | null;
  isTransfer: boolean;
  /** Calculado pelo servidor, com o hoje de São Paulo. */
  status: EntryStatus;
}

/** GET /financial/entries/{id}. */
export interface EntryDetail extends Entry {
  bill: { id: string; number: number } | null;
}

export interface EntriesTotals {
  settledBalance: string;
  inPending: string;
  outPending: string;
  settledCount: number;
  inPendingCount: number;
  outPendingCount: number;
}

/** Os totais são do filtro inteiro, não da página. */
export interface EntriesPage extends CursorPage<Entry> {
  total: number;
  totals: EntriesTotals;
}

export const entryKey = (id: string) => ['financial', 'entry', id] as const;

export const useEntry = (id: string, enabled = true) =>
  useQuery({
    queryKey: entryKey(id),
    queryFn: ({ signal }) => api.get<EntryDetail>(`/financial/entries/${id}`, undefined, { signal }),
    enabled,
  });

/** Lançamentos com vencimento no mês. */
export const monthRange = (month: string) => ({ from: startOfMonth(month), to: endOfMonth(month) });

export const dayOf = (value: string) => value.slice(0, 10);

const STATUS: Record<EntryStatus, { tone: BadgeTone } & Record<Direction, string>> = {
  settled: { tone: 'success', IN: 'Recebida', OUT: 'Paga' },
  pending: { tone: 'warning', IN: 'A receber', OUT: 'A pagar' },
  overdue: { tone: 'danger', IN: 'Vencida', OUT: 'Vencida' },
};
export const entryStatus = ({ status, direction }: Pick<Entry, 'status' | 'direction'>) => ({
  label: STATUS[status][direction],
  tone: STATUS[status].tone,
});

export const kindLabels = (direction: Direction) =>
  direction === 'IN' ? ENTRY_IN_KIND_LABEL : ENTRY_OUT_KIND_LABEL;

/** "Marcar como recebida" ou "Marcar como paga". */
export const settleLabel = (direction: Direction) =>
  direction === 'IN' ? 'Marcar como recebida' : 'Marcar como paga';

// A tarifa de uma cobrança paga é lançada pelo servidor, com o nome do serviço e um número interno no documento.
const FEE = /^Tarifa (?:Asaas|Efí Bank|do provedor) — /;
export const entryTitle = ({ description }: Pick<Entry, 'description'>) =>
  description.replace(FEE, 'Tarifa bancária — ');
export const entryDocument = ({ documentNumber }: Pick<Entry, 'documentNumber'>) =>
  documentNumber && !/^[a-z]+-fee:/.test(documentNumber) ? documentNumber : null;

/** O que a pessoa pode fazer com o lançamento: as recusas do servidor viram ações que não aparecem. */
export function entryAbilities(entry: Entry, readOnly: boolean) {
  const can = (allowed: boolean) => !readOnly && allowed;
  const charged = hasActiveCharge(entry);
  return {
    edit: can(!entry.isTransfer),
    remove: can(!entry.billId && !charged),
    settle: can(!entry.isTransfer && !entry.settled && !charged),
    // O valor pago pela cobrança já entrou: reabrir o lançamento só deixaria os dois em desacordo.
    unsettle: can(!entry.isTransfer && entry.settled && !isPaidByCharge(entry)),
    issueCharge: can(
      entry.direction === 'IN' &&
        !entry.settled &&
        !charged &&
        entry.account.chargeEnabled &&
        !!entry.counterpart,
    ),
    cancelCharge: can(isOpenCharge(entry)),
  };
}

/** Realizado, a receber e a pagar do mês: os indicadores dos Lançamentos e do Início. */
export function monthTotals(totals: EntriesTotals | undefined) {
  const items = [
    {
      label: 'Realizado',
      value: totals?.settledBalance ?? '0',
      count: totals?.settledCount ?? 0,
      tone: isNegative(totals?.settledBalance) ? 'danger' : 'success',
    },
    {
      label: 'A receber',
      value: totals?.inPending ?? '0',
      count: totals?.inPendingCount ?? 0,
      tone: 'warning',
    },
    {
      label: 'A pagar',
      value: totals?.outPending ?? '0',
      count: totals?.outPendingCount ?? 0,
      tone: 'warning',
    },
  ] as const;
  const total = items.reduce((sum, item) => sum + item.count, 0);
  return items.map((item) => ({
    ...item,
    hint: plural(item.count, 'lançamento', 'lançamentos'),
    share: total ? item.count / total : 0,
  }));
}
