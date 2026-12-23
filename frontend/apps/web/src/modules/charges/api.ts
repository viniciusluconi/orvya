import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ChargeAccountSettings, ChargeGroup } from '@orvya/shared';
import { api } from '@/lib/api';
import { useAccounts, type Account } from '@/modules/financial/api';

// Tipos da aba Financeiro › Cobranças (espelho das cobranças no provedor credenciado na conta).

/** O que o provedor da conta oferece (formas de pagamento, parcelamento, NFS-e, Correios, campos editáveis). */
export interface ChargeCapabilities {
  customers: boolean;
  invoices: boolean;
  installments: boolean;
  billingTypes: string[];
  installmentBillingTypes: string[] | null;
  webhookAutoSetup: boolean;
  editableFields: (
    'value' | 'dueDate' | 'billingType' | 'description' | 'fine' | 'interest' | 'discount' | 'postalService'
  )[];
  fixedFine: boolean;
  postalService: boolean;
  feeReporting: boolean;
  sandboxOverdue: boolean;
  pixOnBoleto: boolean;
}
export const FULL_CAPABILITIES: ChargeCapabilities = {
  customers: true,
  invoices: true,
  installments: true,
  webhookAutoSetup: true,
  billingTypes: ['UNDEFINED', 'BOLETO', 'CREDIT_CARD', 'PIX'],
  installmentBillingTypes: null,
  editableFields: [
    'value',
    'dueDate',
    'billingType',
    'description',
    'fine',
    'interest',
    'discount',
    'postalService',
  ],
  fixedFine: true,
  postalService: true,
  feeReporting: true,
  sandboxOverdue: true,
  pixOnBoleto: false,
};
export interface ChargeProviderInfo {
  provider: 'ASAAS' | 'EFI' | null;
  settings: ChargeAccountSettings;
  capabilities: ChargeCapabilities | null;
  /** Ordenações aceitas pela listagem (`created` = emissão). Ausente numa API anterior, que só ordena por vencimento. */
  listSorts?: string[];
  /** Vincular contato e a aba Cobranças do contato existem nesta API (ausente numa anterior). */
  contactLinks?: boolean;
}

/** Provedor, padrões e recursos da conta (mesma consulta da página de credenciamento). */
export function useChargeProvider(accountId: string) {
  return useQuery({
    queryKey: ['financial', 'accounts', accountId, 'asaas'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<ChargeProviderInfo>(`/financial/accounts/${accountId}/charge-provider`, undefined, { signal }),
    enabled: !!accountId,
  });
}

export interface ChargeSyncStatus {
  supported: boolean;
  syncedAt: string | null;
  from: string | null;
  /** Cobranças emitidas fora do Orvya no espelho. */
  external: number;
}

/** Espelho das cobranças (Efí) na leitura: desde quando cobre e, em `problem`, por que pode estar incompleto. */
export interface ChargeMirror {
  syncedAt: string | null;
  from: string | null;
  problem: 'UNAVAILABLE' | 'BUSY' | null;
  message: string | null;
  /** O período passa do limite da busca na Efí ou, sem data inicial, ela já está no limite: não há como trazer mais. */
  limited?: boolean;
}

/** Espelho local das cobranças (Efí): situação da sincronização e o botão "Sincronizar". */
export function useChargeSync(accountId: string, enabled: boolean) {
  const qc = useQueryClient();
  const status = useQuery({
    queryKey: ['financial', 'charges', 'sync', accountId],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<ChargeSyncStatus>('/financial/charges/sync', { accountId }, { signal }),
    enabled: enabled && !!accountId,
    refetchInterval: 60_000,
  });
  const run = useMutation({
    mutationFn: () =>
      api.post<ChargeSyncStatus & { listed: number; written: number; busy?: boolean }>(
        '/financial/charges/sync',
        {
          accountId,
        },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['financial', 'charges'] }),
  });
  return { status, run };
}

export interface ChargeGroupSummary {
  value: string;
  netValue: string;
  count: number;
  customers: number;
  share: number;
}
export interface ChargeSummary {
  accountId: string;
  provider: string;
  environment: string | null;
  total: string;
  groups: Record<ChargeGroup, ChargeGroupSummary>;
  /** Null ou ausente: a consulta foi direto ao provedor. */
  mirror?: ChargeMirror | null;
}
export interface ChargeRow {
  id: string;
  customerId: string;
  customerName: string;
  customerEmail: string | null;
  contactId: string | null;
  value: string;
  netValue: string | null;
  description: string | null;
  billingType: string;
  billingTypeLabel: string;
  status: string;
  statusLabel: string;
  group: ChargeGroup | null;
  dueDate: string;
  paymentDate: string | null;
  dateCreated: string | null;
  invoiceUrl: string | null;
  bankSlipUrl: string | null;
  installment: string | null;
  installmentNumber: number | null;
  postalService: boolean;
  fine: { value: number; type: string } | null;
  interestPct: number | null;
  discount: { value: number; type: string; dueDateLimitDays: number } | null;
  origin: 'entry' | 'bill' | null;
  /** Emitida pelo Orvya ou fora dele (painel/app do provedor). */
  source?: 'ORVYA' | 'PROVIDER';
  editable: boolean;
  removable: boolean;
  printable: boolean;
  invoice: { id: string; status: string; number: string | null; pdfUrl: string | null } | null;
  /** Só na emissão: o que o provedor não aceitou como foi pedido (texto cortado, prazo recusado). */
  notice?: string;
  /** Efí: linha de carnê (parcelas agrupadas) ou cobrança avulsa. */
  kind?: 'CHARGE' | 'CARNET';
  carnet?: {
    id: string;
    parcels: number;
    paid: number;
    nextDueDate: string | null;
    /** Parcelas que atendem ao período e aos filtros da lista, e o valor delas. */
    matchedCount?: number;
    matchedValue?: string;
  } | null;
}
export interface ChargesPage {
  items: ChargeRow[];
  /** Linhas da lista (o carnê conta como uma). */
  total: number;
  /** Valor das cobranças e parcelas que atendem ao período e aos filtros, como nos cartões. */
  totalValue: string;
  /** Quantas são essas cobranças e parcelas. */
  chargeCount?: number;
  existing: number;
  page: number;
  pageSize: number;
  mirror?: ChargeMirror | null;
}

/** Pagador da cobrança e os contatos com o mesmo CPF/CNPJ (`duplicate`: mais de um). */
export interface ChargeContactCandidates {
  payer: { name: string | null; document: string | null; email: string | null };
  linked: { id: string; name: string } | null;
  candidates: { id: string; name: string; kind: 'PERSON' | 'COMPANY'; email: string | null }[];
  duplicate: boolean;
}
export interface ChargeContactLinked {
  contact: { id: string; name: string };
  /** Cobranças que passaram ao contato (na Efí, as do mesmo pagador; no Asaas, as do cliente do provedor). */
  linked: number;
  created?: boolean;
}

/** Aba Cobranças do contato: cobranças de todas as contas credenciadas; a conta com falha volta com `error`. */
export interface ContactCharges {
  items: (ChargeRow & { accountId: string; accountName: string })[];
  accounts: { id: string; name: string; provider: string; error?: string; mirror?: ChargeMirror | null }[];
}
export interface ChargeInvoiceView {
  invoice: {
    id: string;
    status: string;
    statusDescription: string | null;
    number: string | null;
    pdfUrl: string | null;
    xmlUrl: string | null;
    effectiveDate: string | null;
    value: number | null;
  } | null;
  canIssue: boolean;
  defaults: { serviceDescription: string; value: string; effectiveDate: string; customerName: string | null };
}
export interface MunicipalService {
  id: string;
  description: string;
  issTax?: number | null;
}

/** Períodos do filtro "Este mês ▾" (por data de vencimento). */
export type ChargePeriod = 'this-month' | 'last-month' | 'next-month' | 'last-30' | 'this-year' | 'all';
export const PERIOD_LABEL: Record<ChargePeriod, string> = {
  'this-month': 'Este mês',
  'last-month': 'Mês passado',
  'next-month': 'Próximo mês',
  'last-30': 'Últimos 30 dias',
  'this-year': 'Este ano',
  all: 'Todo o período',
};

const iso = (d: Date) => d.toISOString().slice(0, 10);
export function periodRange(p: ChargePeriod, today: string): { from?: string; to?: string } {
  const [y, m] = today.split('-').map(Number);
  const month = (offset: number) => ({
    from: iso(new Date(Date.UTC(y, m - 1 + offset, 1))),
    to: iso(new Date(Date.UTC(y, m + offset, 0))),
  });
  if (p === 'this-month') return month(0);
  if (p === 'last-month') return month(-1);
  if (p === 'next-month') return month(1);
  if (p === 'last-30')
    return { from: iso(new Date(Date.parse(`${today}T12:00:00Z`) - 29 * 86400_000)), to: today };
  if (p === 'this-year') return { from: `${y}-01-01`, to: `${y}-12-31` };
  return {};
}

/** Contas financeiras credenciadas num provedor de cobrança — a aba Cobranças só existe quando há ao menos uma. */
export const chargeAccounts = (accounts: Account[] | undefined) =>
  (accounts ?? []).filter((a) => a.chargeEnabled && a.isActive);

/**
 * Aba Cobranças do contato: só com conta credenciada e quando a API publicada já tem o vínculo com contatos
 * (`contactLinks` no provedor da conta); antes disso a rota não existe.
 */
export function useContactChargesEnabled(enabled: boolean) {
  const accounts = useAccounts(enabled);
  const first = chargeAccounts(accounts.data)[0];
  return !!useChargeProvider(enabled && first ? first.id : '').data?.contactLinks;
}
