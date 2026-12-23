import type { ChargeAccountSettings, ChargeGroup } from '@orvya/shared';

export interface Adjustment {
  type: string;
  value: number;
}

/**
 * Cobrança como vem nas listas. Um carnê é uma linha só (`kind: 'CARNET'`), com o identificador `carnet:<id>`. As datas são
 * dias ('AAAA-MM-DD').
 */
export interface Charge {
  id: string;
  kind: 'CHARGE' | 'CARNET';
  carnet: { id: string; parcels: number; paid: number; nextDueDate: string | null } | null;
  customerName: string;
  customerEmail: string | null;
  /** Contato do Orvya ligado ao pagador. */
  contactId: string | null;
  value: string;
  /** O que entra na conta depois das tarifas, quando a conta informa. */
  netValue: string | null;
  description: string | null;
  billingType: string | null;
  billingTypeLabel: string | null;
  status: string | null;
  /** Vazio nas estornadas, contestadas e canceladas. */
  group: ChargeGroup | null;
  dueDate: string | null;
  paymentDate: string | null;
  dateCreated: string | null;
  /** Página de pagamento do cliente. */
  invoiceUrl: string | null;
  bankSlipUrl: string | null;
  /** Parcelamento a que pertence; nas parcelas de carnê, o identificador do carnê. */
  installment: string | null;
  installmentNumber: number | null;
  postalService: boolean;
  fine: Adjustment | null;
  interestPct: number | null;
  discount: (Adjustment & { dueDateLimitDays: number }) | null;
  /** Registro do Orvya que gerou a cobrança. */
  origin: 'entry' | 'bill' | null;
  source: 'ORVYA' | 'PROVIDER';
  editable: boolean;
  removable: boolean;
  /** Tem boleto em PDF e ainda não foi paga. */
  printable: boolean;
}

/** GET /financial/charges: paginada por número de página. */
export interface ChargesPage {
  items: Charge[];
  total: number;
  totalValue: string;
  /** Cobranças do período antes dos demais filtros: zero é uma conta que ainda não emitiu nada. */
  existing: number;
}

export interface ChargeSummary {
  environment: string | null;
  groups: Record<ChargeGroup, { value: string; count: number; share: number }>;
}

/** O que a conta oferece e os padrões dela para multa, juros e desconto. */
export interface ChargeAccountInfo {
  provider: 'ASAAS' | 'EFI' | null;
  environment: string | null;
  settings: ChargeAccountSettings;
  capabilities: {
    installments: boolean;
    billingTypes: string[];
    /** Formas que aceitam parcelas; vazio, todas. */
    installmentBillingTypes: string[] | null;
    fixedFine: boolean;
  } | null;
}

export interface Payer {
  name: string | null;
  /** CPF ou CNPJ, só algarismos. */
  document: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
}

export interface HistoryEntry {
  /** Horário de Brasília, sem fuso ("2026-10-28 15:16:52"). */
  at: string;
  message: string;
}

export interface ChargeItem {
  name: string;
  value: number;
  amount: number;
}

interface Links {
  view: string | null;
  pdf: string | null;
}

/** GET /financial/charges/{id}/detail: só nas contas que têm consulta por cobrança. */
export interface ChargeDetail {
  charge: Charge;
  customer: Payer | null;
  history: HistoryEntry[] | null;
  items: ChargeItem[] | null;
  links: Links | null;
  carnet: { id: string; parcel: number | null; parcels: number | null } | null;
}

export interface Parcel extends Charge {
  links: Links | null;
  canceled: boolean;
}

/** GET /financial/charges/carnets/{id}. */
export interface CarnetDetail {
  id: string;
  status: string;
  value: string;
  createdAt: string | null;
  parcelsCount: number;
  paid: number;
  nextDueDate: string | null;
  customer: Payer | null;
  history: HistoryEntry[] | null;
  items: ChargeItem[] | null;
  links: Links | null;
  parcels: Parcel[];
}

/** GET /financial/charges/contacts/{id}: uma conta que não respondeu volta com `error`, e as outras vêm assim mesmo. */
export interface ContactCharges {
  items: (Charge & { accountId: string; accountName: string })[];
  accounts: { id: string; name: string; error?: string }[];
}
