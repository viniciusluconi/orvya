import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { ReactElement } from 'react';
import { vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { FULL_CAPABILITIES, type ChargeRow, type ChargesPage } from './api';
import { ChargesList, EMPTY_LIST_FILTERS, type ListFilters } from './ChargesList';

// Peças comuns aos testes da lista de Cobranças.

export const chargeRow = (id: string, extra: Partial<ChargeRow> = {}) =>
  ({
    id,
    kind: 'CHARGE',
    customerName: `Cliente ${id}`,
    customerEmail: null,
    contactId: null,
    value: '150.00',
    description: 'Acordo',
    billingType: 'BOLETO',
    billingTypeLabel: 'Boleto Bancário',
    status: 'PENDING',
    statusLabel: 'Aguardando pagamento',
    group: 'PENDING',
    dueDate: '2099-12-01',
    paymentDate: null,
    dateCreated: '2099-11-10',
    invoiceUrl: null,
    bankSlipUrl: null,
    installment: null,
    installmentNumber: null,
    origin: null,
    source: 'ORVYA',
    editable: true,
    removable: true,
    printable: true,
    invoice: null,
    carnet: null,
    ...extra,
  }) as unknown as ChargeRow;

export const carnetRow = (id: string, extra: Partial<ChargeRow> = {}) =>
  chargeRow(`carnet:${id}`, {
    kind: 'CARNET',
    billingType: 'CARNET',
    billingTypeLabel: 'Carnê',
    status: 'UP_TO_DATE',
    statusLabel: 'Em dia',
    value: '1200.00',
    installment: id,
    carnet: { id, parcels: 12, paid: 2, nextDueDate: '2099-12-01' },
    editable: false,
    ...extra,
  });

export const chargesPage = (items: ChargeRow[], extra: Partial<ChargesPage> = {}): ChargesPage => ({
  items,
  total: items.length,
  totalValue: '150.00',
  existing: items.length,
  page: 1,
  pageSize: 30,
  ...extra,
});

const EFI = {
  provider: 'EFI',
  settings: {},
  capabilities: {
    ...FULL_CAPABILITIES,
    invoices: false,
    billingTypes: ['BOLETO', 'CREDIT_CARD', 'CARNET'],
    installmentBillingTypes: ['CARNET'],
    editableFields: ['dueDate'],
  },
  listSorts: ['dueDate', 'created'],
};
const ASAAS = { ...EFI, provider: 'ASAAS', capabilities: FULL_CAPABILITIES };

type Get = (path: string, query: Record<string, unknown>) => unknown;

/** API da conta: o provedor, a lista e, em `other`, as demais consultas. */
export function mockCharges(provider: 'EFI' | 'ASAAS', list: Get, other: Get = () => ({})) {
  return vi
    .spyOn(api, 'get')
    .mockImplementation((async (path: string, query: Record<string, unknown> = {}) =>
      path.endsWith('/charge-provider')
        ? provider === 'EFI'
          ? EFI
          : ASAAS
        : path === '/financial/charges'
          ? list(path, query)
          : other(path, query)) as typeof api.get);
}

export function openWithProviders(ui: ReactElement, url = '/') {
  let search = '';
  const Search = () => ((search = useLocation().search), null);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={[url]}>
          <Search />
          {ui}
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return { search: () => decodeURIComponent(search), client };
}

export const openList = (filters: Partial<ListFilters> = {}, url = '/', creating = false) =>
  openWithProviders(
    <ChargesList
      accountId="acc"
      filters={{ ...EMPTY_LIST_FILTERS, ...filters }}
      onFilters={vi.fn()}
      creating={creating}
      setCreating={vi.fn()}
    />,
    url,
  );
