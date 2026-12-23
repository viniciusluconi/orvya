import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

// Tipos e consultas compartilhadas do módulo financeiro.

export interface Account {
  id: string;
  name: string;
  kind: 'CHECKING' | 'OTHER';
  isDefault: boolean;
  isActive: boolean;
  startDate: string | null;
  openingBalance: string;
  bankCode: string | null;
  agency: string | null;
  accountNumber: string | null;
  managerContactId: string | null;
  manager: { id: string; name: string } | null;
  /** Provedor de cobrança credenciado (ASAAS | EFI); null em contas antigas do Asaas ou não credenciadas. */
  chargeProvider: string | null;
  chargeEnabled: boolean;
  chargeStatus: string | null;
  chargeEnvironment: string | null;
  chargeKeyLast4: string | null;
  balance: string;
  pendingIn: string;
  pendingOut: string;
  forecastBalance: string;
}
export interface Category {
  id: string;
  name: string;
  color: string;
  parentId: string | null;
  allowsEntries: boolean;
  isSystem: boolean;
  defaultFor: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  entriesCount: number;
  children?: Category[];
}
export interface CostCenter {
  id: string;
  name: string;
  status: 'ACTIVE' | 'INACTIVE';
  entriesCount: number;
}
export interface Entry {
  id: string;
  direction: 'IN' | 'OUT';
  kind: string;
  settled: boolean;
  dueDate: string;
  settledAt: string | null;
  counterpartId: string | null;
  counterpart: { id: string; name: string } | null;
  description: string;
  value: string;
  documentNumber: string | null;
  attachments?: { id: string; index: number; name: string }[];
  categoryId: string;
  category: { id: string; name: string; color: string; parentId: string | null };
  costCenterId: string | null;
  costCenter: { id: string; name: string } | null;
  accountId: string;
  account: { id: string; name: string; chargeProvider: string | null; chargeEnabled: boolean };
  matterId: string | null;
  matter: { id: string; title: string } | null;
  recurringMonthly: boolean;
  recurrenceGroupId: string | null;
  transferId: string | null;
  billId: string | null;
  status: 'settled' | 'pending' | 'overdue';
  isTransfer: boolean;
  chargeExternalId: string | null;
  chargeStatus: string | null;
  chargeUrl: string | null;
  boletoUrl: string | null;
  identificationField: string | null;
  pixPayload: string | null;
  /** Valor que o provedor de cobrança recebeu (com juros, multa ou desconto); nulo sem pagamento por ele. */
  chargePaidValue?: string | null;
  /** A conta não usa mais o provedor que emitiu a cobrança em aberto; vem só na leitura do lançamento. */
  chargeDetached?: boolean;
  recurrenceCount?: number;
  bill?: { id: string; number: number; status: string } | null;
}
export interface EntriesPage {
  items: Entry[];
  nextCursor: string | null;
  total: number;
  totals: {
    in: string;
    out: string;
    balance: string;
    inSettled: string;
    outSettled: string;
    settledBalance: string;
    inPending: string;
    outPending: string;
    settledCount: number;
    inPendingCount: number;
    outPendingCount: number;
  };
}
export interface ToBillRow {
  clientId: string;
  clientName: string;
  expenses: string;
  honoraries: string;
  total: string;
  itemsCount: number;
}
export interface TaxItem {
  name: string;
  pct: number;
  base: string;
  value: string;
  applied: boolean;
}
export interface BillTaxes {
  taxableBase: string;
  expensesTotal: string;
  totalRetained: string;
  simplesNacional: boolean;
  items: TaxItem[];
}
export interface Bill {
  id: string;
  number: number;
  clientId: string;
  client: { id: string; name: string };
  issueDate: string;
  dueDate: string;
  grossValue: string;
  netValue: string;
  taxes: BillTaxes;
  status: 'OPEN' | 'OVERDUE' | 'PAID' | 'CANCELED';
  statusLabel: string;
  paidAt: string | null;
  entryId: string | null;
  notes: string | null;
  chargeProvider?: string | null;
  chargeExternalId: string | null;
  chargeStatus: string | null;
  chargeUrl: string | null;
  boletoUrl: string | null;
  identificationField: string | null;
  pixPayload: string | null;
  entry: {
    id: string;
    settled: boolean;
    settledAt: string | null;
    accountId: string;
    account?: { id: string; name: string; chargeProvider?: string | null; chargeEnabled: boolean };
  } | null;
}
export interface BillDetail extends Bill {
  honoraries: {
    id: string;
    description: string;
    dueDate: string | null;
    value: string;
    status: string;
    receivedValue: string | null;
    matter: { title: string } | null;
  }[];
  expenses: {
    id: string;
    description: string;
    date: string;
    value: string;
    status: string;
    matter: { title: string } | null;
  }[];
}
export interface ChargeResult {
  invoiceUrl: string | null;
  bankSlipUrl: string | null;
  identificationField: string | null;
  pix: { payload: string; expiresAt: string | null } | null;
  status: string | null;
  value?: string;
  dueDate?: string;
  /** Na emissão: o que o provedor não aceitou como foi pedido (texto cortado, prazo recusado). */
  notice?: string;
}

export const useAccounts = (enabled = true) =>
  useQuery({
    enabled,
    queryKey: ['financial', 'accounts'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Account[]>('/financial/accounts', undefined, { signal }),
  });
export const useCategories = () =>
  useQuery({
    queryKey: ['financial', 'categories'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{ count: number; items: Category[] }>('/financial/categories', undefined, { signal }),
  });
export const useCostCenters = () =>
  useQuery({
    queryKey: ['financial', 'cost-centers'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<CostCenter[]>('/financial/cost-centers', undefined, { signal }),
  });

/** Opções de categoria para selects: só ativas que permitem lançamento, e a já escolhida (`current`); filhas indentadas sob o pai. */
export function categoryOptions(items: Category[] | undefined, current?: string | null) {
  const out: { value: string; label: string; disabled?: boolean }[] = [];
  for (const c of items ?? []) {
    const visible = c.status === 'ACTIVE' || c.id === current;
    const kids = (c.children ?? []).filter((k) => k.status === 'ACTIVE' || k.id === current);
    if (!visible && !kids.length) continue;
    if (visible && (c.allowsEntries || c.id === current)) out.push({ value: c.id, label: c.name });
    else if (kids.length) out.push({ value: `__${c.id}`, label: c.name, disabled: true });
    for (const k of kids)
      if (k.allowsEntries || k.id === current) out.push({ value: k.id, label: `   ${k.name}` });
  }
  return out;
}

const PAID_CHARGE_STATUS = [
  'RECEIVED',
  'CONFIRMED',
  'RECEIVED_IN_CASH',
  'DUNNING_RECEIVED',
  'REFUND_REQUESTED',
  'REFUND_IN_PROGRESS',
  'CHARGEBACK_REQUESTED',
  'CHARGEBACK_DISPUTE',
  'AWAITING_CHARGEBACK_REVERSAL',
];

/** Valor que entrou quando difere do lançamento (juros, multa ou desconto da cobrança): a regra dos saldos em `EntryValue.php`. */
export const paidValue = (e: Pick<Entry, 'settled' | 'value' | 'chargePaidValue' | 'chargeStatus'>) =>
  e.settled &&
  Number(e.chargePaidValue) > 0 &&
  Number(e.chargePaidValue) !== Number(e.value) &&
  PAID_CHARGE_STATUS.includes(e.chargeStatus ?? '')
    ? e.chargePaidValue!
    : null;

export const ENTRY_STATUS_LABEL = {
  settled: { IN: 'Recebida', OUT: 'Paga' },
  pending: { IN: 'A receber', OUT: 'A pagar' },
  overdue: { IN: 'Vencida', OUT: 'Vencida' },
} as const;
