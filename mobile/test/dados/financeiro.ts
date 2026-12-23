import { ActionSheetIOS, Alert } from 'react-native';
import { fireEvent, screen } from '../telas';
import type { Account, Category, CostCenter } from '@/features/financeiro/accounts';
import type { BillDetail } from '@/features/financeiro/bills';
import type { EntriesPage, EntryDetail } from '@/features/financeiro/entries';

/** Congela só a data, em 22/12/2026: os temporizadores seguem de verdade, para as consultas responderem. */
export const freezeToday = () =>
  jest.useFakeTimers({
    now: new Date('2026-12-22T15:00:00Z'),
    doNotFake: [
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
  });

/** Responde às perguntas do sistema tocando no botão com este nome, e guarda o que elas diziam. */
export function answerAlert(label: string) {
  const asked: string[] = [];
  jest.spyOn(Alert, 'alert').mockImplementation((title, message, buttons) => {
    asked.push([title, message].filter(Boolean).join(' '));
    buttons?.find((button) => button.text === label)?.onPress?.();
  });
  return asked;
}

/** Escolhe um item dos menus que se abrirem e guarda os que estavam neles. */
export function answerMenu(label: string) {
  const shown: string[][] = [];
  jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((options, callback) => {
    shown.push(options.options);
    callback(options.options.indexOf(label));
  });
  return shown;
}

export const typeIn = (label: string, text: string) =>
  fireEvent.changeText(screen.getByLabelText(label), text);

/** Escolhe na folha de opções, que fica por cima do campo com o mesmo texto. */
export async function choose(label: string, option: string) {
  await fireEvent.press(screen.getByLabelText(label));
  await fireEvent.press((await screen.findAllByText(option)).at(-1)!);
}

export const save = () => fireEvent.press(screen.getByText('Salvar'));

/** Dia como a API manda: meia-noite em UTC. */
export const day = (iso: string) => `${iso}T00:00:00.000Z`;

export const account = (changes: Partial<Account> = {}): Account => ({
  id: 'a-caixa',
  name: 'Caixa do escritório',
  kind: 'OTHER',
  isDefault: true,
  isActive: true,
  bankCode: null,
  agency: null,
  accountNumber: null,
  chargeEnabled: false,
  balance: '1500.00',
  forecastBalance: '1900.10',
  ...changes,
});

export const BANK = account({
  id: 'a-banco',
  name: 'Banco Exemplo',
  kind: 'CHECKING',
  isDefault: false,
  bankCode: '999 - Banco Exemplo',
  agency: '0001-2',
  accountNumber: '12345-6',
  chargeEnabled: true,
  balance: '-200.10',
  forecastBalance: '-100',
});
export const ACCOUNTS = [account(), BANK];

const category = (id: string, name: string, changes: Partial<Category> = {}): Category => ({
  id,
  name,
  color: '#2E60FF',
  allowsEntries: true,
  defaultFor: null,
  status: 'ACTIVE',
  children: [],
  ...changes,
});
export const CATEGORIES = {
  count: 6,
  items: [
    category('k-aluguel', 'Aluguel'),
    category('k-despesa', 'Despesa do cliente', { defaultFor: 'EXPENSE' }),
    category('k-honorarios', 'Honorários', { defaultFor: 'HONORARY' }),
    category('k-impostos', 'Impostos', {
      allowsEntries: false,
      children: [category('k-irrf', 'IRRF'), category('k-antigo', 'Imposto antigo', { status: 'INACTIVE' })],
    }),
  ],
};

export const COST_CENTERS: CostCenter[] = [
  { id: 'c-civel', name: 'Cível', status: 'ACTIVE' },
  { id: 'c-antigo', name: 'Filial antiga', status: 'INACTIVE' },
];

/** Entrada a receber de um cliente. Troque o que o teste precisar. */
export const entry = (changes: Partial<EntryDetail> = {}): EntryDetail => ({
  id: 'l-1',
  direction: 'IN',
  kind: 'HONORARY',
  settled: false,
  dueDate: day('2026-12-22'),
  settledAt: null,
  counterpart: { id: 'p-marina', name: 'Marina Duarte' },
  description: 'Honorários de dezembro',
  value: '1500',
  documentNumber: null,
  attachments: [],
  categoryId: 'k-honorarios',
  category: { id: 'k-honorarios', name: 'Honorários', color: '#2E60FF' },
  costCenterId: null,
  costCenter: null,
  accountId: 'a-caixa',
  account: { id: 'a-caixa', name: 'Caixa do escritório', chargeEnabled: false },
  matterId: null,
  matter: null,
  recurringMonthly: false,
  recurrenceGroupId: null,
  billId: null,
  isTransfer: false,
  status: 'pending',
  chargeExternalId: null,
  chargeStatus: null,
  chargeUrl: null,
  boletoUrl: null,
  identificationField: null,
  pixPayload: null,
  bill: null,
  ...changes,
});

/** Cobrança emitida e ainda não paga. */
export const CHARGE = {
  chargeExternalId: 'cob-1',
  chargeStatus: 'PENDING',
  chargeUrl: 'https://pagamento.exemplo.com.br/cob-1',
  boletoUrl: 'https://pagamento.exemplo.com.br/cob-1.pdf',
  identificationField: '34191790010104351004791020150008291070026000',
  pixPayload: '00020126360014br.gov.bcb.pix0114exemplo-de-teste',
};

export const SETTLED = entry({
  id: 'l-2',
  description: 'Consulta inicial',
  value: '320.5',
  settled: true,
  status: 'settled',
  dueDate: day('2026-12-05'),
  settledAt: day('2026-12-07'),
  costCenterId: 'c-civel',
  costCenter: { id: 'c-civel', name: 'Cível' },
  documentNumber: 'NF 88',
});
export const RENT = entry({
  id: 'l-3',
  direction: 'OUT',
  kind: 'STANDALONE',
  description: 'Aluguel do escritório',
  value: '2500',
  status: 'overdue',
  dueDate: day('2026-12-05'),
  counterpart: { id: 'p-imobiliaria', name: 'Imobiliária Central' },
  categoryId: 'k-aluguel',
  category: { id: 'k-aluguel', name: 'Aluguel', color: '#FF0000' },
  recurringMonthly: true,
  recurrenceGroupId: 'serie-1',
});
export const TRANSFER = entry({
  id: 'l-4',
  direction: 'OUT',
  kind: 'TRANSFER',
  description: 'Reforço de caixa (para Banco Exemplo)',
  value: '400',
  settled: true,
  status: 'settled',
  settledAt: day('2026-12-22'),
  counterpart: null,
  isTransfer: true,
});

export const page = (items: EntryDetail[], changes: Partial<EntriesPage> = {}): EntriesPage => ({
  items,
  nextCursor: null,
  total: items.length,
  totals: {
    settledBalance: '320.50',
    inPending: '1500.00',
    outPending: '2500.00',
    settledCount: 1,
    inPendingCount: 1,
    outPendingCount: 1,
  },
  ...changes,
});

export const LISTS = {
  'GET /financial/accounts': ACCOUNTS,
  'GET /financial/categories': CATEGORIES,
  'GET /financial/cost-centers': COST_CENTERS,
};

export const bill = (changes: Partial<BillDetail> = {}): BillDetail => ({
  id: 'f-1',
  number: 12,
  client: { id: 'p-marina', name: 'Marina Duarte' },
  issueDate: day('2026-12-01'),
  dueDate: day('2026-12-28'),
  grossValue: '2300',
  netValue: '2200.30',
  status: 'OPEN',
  paidAt: null,
  notes: null,
  taxes: {
    simplesNacional: false,
    items: [
      { name: 'PCC', pct: 4.65, value: '99.70', applied: true },
      { name: 'IRRF', pct: 1.5, value: '0.00', applied: false },
    ],
  },
  entry: {
    id: 'l-9',
    accountId: 'a-caixa',
    account: { id: 'a-caixa', name: 'Caixa do escritório', chargeEnabled: false },
  },
  honoraries: [
    {
      id: 'h-1',
      description: 'Honorários iniciais',
      value: '2150',
      dueDate: day('2026-12-10'),
      matter: { id: 'm-1', title: 'Marina Duarte x Banco Exemplo' },
    },
  ],
  expenses: [
    { id: 'd-1', description: 'Custas iniciais', value: '150', date: day('2026-12-03'), matter: null },
  ],
  chargeExternalId: null,
  chargeStatus: null,
  chargeUrl: null,
  boletoUrl: null,
  identificationField: null,
  pixPayload: null,
  ...changes,
});

/** Pesquisa de contatos e de processos nos campos. */
export const SUGGESTIONS = {
  'GET /suggest': ({ query }: { query: URLSearchParams }) =>
    query.get('type') === 'matter'
      ? [{ id: 'm-1', label: 'Marina Duarte x Banco Exemplo', sublabel: null }]
      : [{ id: 'p-marina', label: 'Marina Duarte', sublabel: 'Cliente' }],
};
