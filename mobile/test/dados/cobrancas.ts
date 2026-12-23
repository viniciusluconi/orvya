import type {
  Charge,
  ChargeAccountInfo,
  ChargeDetail,
  CarnetDetail,
  Parcel,
} from '@/features/cobrancas/types';
import type { BillingSummary, Expense, Honorary } from '@/features/honorarios/types';
import { account, day } from './financeiro';

// ---------------------------------------------------------------- honorários e despesas

export const SUMMARY: BillingSummary = {
  honoraries: { count: 3, gross: '9000.00', billedReceivedNet: '2815.50', toBillNet: '4577.25' },
  expenses: { count: 2, reimbursed: '120.00', toReimburse: '80.50' },
  advances: { count: 1, advanced: '100.00', used: '200.50', balance: '-100.50' },
};
export const NO_FEES: BillingSummary = {
  honoraries: { count: 0, gross: '0.00', billedReceivedNet: '0.00', toBillNet: '0.00' },
  expenses: { count: 0, reimbursed: '0.00', toReimburse: '0.00' },
  advances: { count: 0, advanced: '0.00', used: '0.00', balance: '0.00' },
};

const MARINA = { id: 'p-marina', name: 'Marina Duarte' };
const MATTER = { id: 'm-1', title: 'Marina Duarte x Banco Lagoa Clara' };

/** Honorário de valor fixo, ainda a faturar. Troque o que o teste precisar. */
export const honorary = (changes: Partial<Honorary> = {}): Honorary => ({
  id: 'h-1',
  kind: 'FIXED',
  description: 'Honorários iniciais',
  dueDate: day('2027-01-10'),
  value: '1500',
  successPct: null,
  alertOnClose: false,
  recurringMonthly: false,
  status: 'TO_BILL',
  receivedValue: null,
  matterId: MATTER.id,
  consultationId: null,
  clientId: MARINA.id,
  responsibleId: 'u-carla',
  billId: null,
  client: MARINA,
  matter: MATTER,
  consultation: null,
  ...changes,
});
export const SUCCESS = honorary({
  id: 'h-2',
  kind: 'SUCCESS_PERCENTAGE',
  description: 'Percentual sobre o acordo',
  dueDate: null,
  value: null,
  successPct: '12.5',
  alertOnClose: true,
  status: 'PENDING_SUCCESS',
});
export const RECEIVED = honorary({
  id: 'h-3',
  description: 'Contestação',
  dueDate: day('2026-11-05'),
  value: '3000',
  status: 'RECEIVED',
  receivedValue: '2815.5',
  billId: 'f-7',
});

export const expense = (changes: Partial<Expense> = {}): Expense => ({
  id: 'd-1',
  kind: 'CLIENT_EXPENSE',
  date: day('2026-12-20'),
  value: '80.5',
  description: 'Custas iniciais',
  status: 'TO_REIMBURSE',
  attachments: [],
  matterId: MATTER.id,
  consultationId: null,
  clientId: MARINA.id,
  responsibleId: 'u-carla',
  billId: null,
  client: MARINA,
  matter: MATTER,
  consultation: null,
  ...changes,
});

export const feePage = <T>(items: T[], total = items.length) => ({ items, total, nextCursor: null });

export const MEMBERS = [
  {
    userId: 'u-carla',
    name: 'Carla Mendes',
    email: 'carla@exemplo.com.br',
    profile: 'COORDINATOR',
    isAdmin: true,
    status: 'ACTIVE',
  },
  {
    userId: 'u-rafael',
    name: 'Rafael Costa',
    email: 'rafael@exemplo.com.br',
    profile: 'AUTONOMOUS_LAWYER',
    isAdmin: false,
    status: 'ACTIVE',
  },
];

// ---------------------------------------------------------------- cobranças

export const CHARGING = account({ id: 'a-1', name: 'Conta principal', chargeEnabled: true });
export const SECOND = account({ id: 'a-2', name: 'Conta de carnês', isDefault: false, chargeEnabled: true });

const settings: ChargeAccountInfo['settings'] = {
  finePct: 2,
  interestPct: 1,
  discount: null,
  instructions: null,
  notifyPayer: false,
  registerFees: true,
};

/** Conta que só tem a listagem: divide qualquer forma de pagamento e altera a cobrança inteira. */
export const PLAIN_INFO: ChargeAccountInfo = {
  provider: 'ASAAS',
  environment: 'PRODUCTION',
  settings,
  capabilities: {
    installments: true,
    billingTypes: ['UNDEFINED', 'BOLETO', 'CREDIT_CARD', 'PIX'],
    installmentBillingTypes: null,
    fixedFine: true,
  },
};
/** Conta com consulta por cobrança e carnê. */
export const PANEL_INFO: ChargeAccountInfo = {
  provider: 'EFI',
  environment: 'PRODUCTION',
  settings: { ...settings, discount: { type: 'PERCENTAGE', value: 5, dueDateLimitDays: 3 } },
  capabilities: {
    installments: true,
    billingTypes: ['UNDEFINED', 'BOLETO', 'PIX', 'CREDIT_CARD', 'CARNET'],
    installmentBillingTypes: ['CARNET'],
    fixedFine: false,
  },
};

/** Boleto avulso em aberto. */
export const charge = (changes: Partial<Charge> = {}): Charge => ({
  id: 'pay_1',
  kind: 'CHARGE',
  carnet: null,
  customerName: 'Marina Duarte',
  customerEmail: 'marina@exemplo.com.br',
  contactId: 'p-marina',
  value: '1250.00',
  netValue: '1248.01',
  description: 'Honorários de dezembro',
  billingType: 'BOLETO',
  billingTypeLabel: 'Boleto Bancário',
  status: 'PENDING',
  group: 'PENDING',
  dueDate: '2026-12-27',
  paymentDate: null,
  dateCreated: '2026-12-20',
  invoiceUrl: 'https://pagar.exemplo.com.br/i/1',
  bankSlipUrl: 'https://pagar.exemplo.com.br/b/1.pdf',
  installment: null,
  installmentNumber: null,
  postalService: false,
  fine: { value: 2, type: 'PERCENTAGE' },
  interestPct: 1,
  discount: null,
  origin: null,
  source: 'ORVYA',
  editable: true,
  removable: true,
  printable: true,
  ...changes,
});
export const PAID = charge({
  id: 'pay_2',
  customerName: 'Otávio Lemos',
  status: 'RECEIVED',
  group: 'RECEIVED',
  paymentDate: '2026-12-21',
  editable: false,
  removable: false,
  printable: false,
});
export const DISPUTED = charge({
  id: 'pay_3',
  customerName: 'Padaria Sol Nascente',
  status: 'CHARGEBACK_REQUESTED',
  group: null,
  editable: false,
  removable: false,
});
export const CARNET_ROW = charge({
  id: 'carnet:77',
  kind: 'CARNET',
  carnet: { id: '77', parcels: 3, paid: 1, nextDueDate: '2027-01-15' },
  value: '900.00',
  netValue: null,
  description: 'Assessoria mensal',
  billingType: 'CARNET',
  status: 'UP_TO_DATE',
  dueDate: '2027-01-15',
  editable: false,
});

export const chargesPage = (items: Charge[], changes = {}) => ({
  items,
  total: items.length,
  totalValue: '3400.00',
  existing: items.length,
  page: 1,
  pageSize: 30,
  ...changes,
});

const group = (value: string, count: number, share: number) => ({
  value,
  netValue: value,
  count,
  customers: count,
  share,
});
export const TOTALS = {
  environment: 'PRODUCTION',
  groups: {
    RECEIVED: group('1250.00', 1, 0.25),
    CONFIRMED: group('0.00', 0, 0),
    PENDING: group('2150.00', 3, 0.43),
    OVERDUE: group('1600.00', 2, 0.32),
  },
};

const PAYER = {
  name: 'Marina Duarte',
  document: '39053344705',
  email: 'marina@exemplo.com.br',
  phone: '11987654321',
  address: 'Rua das Laranjeiras, 10',
};

/** Resposta da consulta por cobrança. */
export const detail = (changes: Partial<Charge> = {}, more: Partial<ChargeDetail> = {}): ChargeDetail => {
  const row = charge({ id: '501', netValue: null, contactId: null, ...changes });
  return {
    charge: row,
    customer: PAYER,
    history: [
      { at: '2026-12-20 00:00:00', message: 'Cobrança criada' },
      { at: '2026-12-20 15:16:52', message: 'Cobrança enviada por e-mail pela Efí' },
      { at: '2026-12-20 15:20:00', message: 'Url de notificação alterada' },
    ],
    items: [{ name: 'Honorários de dezembro', value: 1250, amount: 1 }],
    links: { view: row.invoiceUrl, pdf: row.bankSlipUrl },
    carnet: null,
    ...more,
  };
};

export const parcel = (number: number, changes: Partial<Parcel> = {}): Parcel => ({
  ...charge({
    id: `60${number}`,
    contactId: null,
    value: '300.00',
    netValue: null,
    description: `Parcela ${number} de 3. Assessoria mensal`,
    billingType: 'CARNET',
    installment: '77',
    installmentNumber: number,
    dueDate: `2027-0${number}-15`,
  }),
  links: { view: `https://pagar.exemplo.com.br/p/${number}`, pdf: null },
  canceled: false,
  ...changes,
});

export const carnet = (changes: Partial<CarnetDetail> = {}): CarnetDetail => ({
  id: '77',
  status: 'UP_TO_DATE',
  value: '900.00',
  createdAt: '2026-12-15 10:00:00',
  parcelsCount: 3,
  paid: 1,
  nextDueDate: '2027-02-15',
  customer: PAYER,
  history: [{ at: '2026-12-15 10:00:00', message: 'Carnê criado' }],
  items: [{ name: 'Assessoria mensal', value: 900, amount: 1 }],
  links: { view: 'https://pagar.exemplo.com.br/c/77', pdf: 'https://pagar.exemplo.com.br/c/77.pdf' },
  parcels: [
    parcel(1, {
      status: 'RECEIVED',
      group: 'RECEIVED',
      paymentDate: '2027-01-14',
      printable: false,
      removable: false,
    }),
    parcel(2),
    parcel(3),
  ],
  ...changes,
});

/** Duas contas que emitem cobranças, cada uma com o que oferece. */
export const CHARGE_ACCOUNTS = {
  'GET /financial/accounts': [CHARGING, SECOND, account({ id: 'a-3', name: 'Caixa', isDefault: false })],
  'GET /financial/accounts/a-1/charge-provider': PLAIN_INFO,
  'GET /financial/accounts/a-2/charge-provider': PANEL_INFO,
};
