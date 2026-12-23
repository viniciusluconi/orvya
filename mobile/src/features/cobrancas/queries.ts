import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { Href } from 'expo-router';
import { useToday } from '@/components/Calendar';
import { useAccounts } from '@/features/financeiro/accounts';
import type { Entry } from '@/features/financeiro/entries';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { ApiError } from '@/lib/errors';
import { useCursorList } from '@/lib/lists';
import { charges } from './api';
import { codesOf, hasPanel, periodRange, type ChargePeriod } from './rules';
import type {
  CarnetDetail,
  Charge,
  ChargeAccountInfo,
  ChargeDetail,
  ChargesPage,
  ChargeSummary,
  ContactCharges,
} from './types';

/** Contas que emitem cobranças, com a padrão na frente. */
export function useChargeAccounts() {
  const query = useAccounts(usePerms().can('financial.access'));
  const accounts = (query.data ?? []).filter((account) => account.chargeEnabled && account.isActive);
  return { query, accounts, main: accounts.find((account) => account.isDefault) ?? accounts[0] };
}

const infoQuery = (accountId: string) => ({
  queryKey: ['financial', 'accounts', accountId, 'charges'],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    api.get<ChargeAccountInfo>(`/financial/accounts/${accountId}/charge-provider`, undefined, { signal }),
  staleTime: 300_000,
});

/** O que a conta oferece e os padrões dela. */
export const useChargeAccountInfo = (accountId: string | undefined) =>
  useQuery({ ...infoQuery(accountId ?? ''), enabled: !!accountId });

export function useChargeSummary(accountId: string, period: ChargePeriod) {
  const range = periodRange(period, useToday());
  return useQuery({
    queryKey: ['financial', 'charges', 'summary', accountId, range],
    queryFn: ({ signal }) => charges.get<ChargeSummary>('/summary', { accountId, ...range }, signal),
  });
}

export interface ChargeFilters {
  q: string;
  status: string | null;
  billingType: string | null;
  period: ChargePeriod;
  source: string | null;
  /** Só as emitidas pela própria pessoa ou a partir dos lançamentos dela. */
  mine: boolean;
}

const PAGE_SIZE = 30;

/** Cobranças da conta, da emissão mais nova para a mais antiga. A API pagina por número; aqui ele faz as vezes do cursor. */
export function useCharges(
  accountId: string,
  { q, status, billingType, period, source, mine }: ChargeFilters,
) {
  const query = {
    accountId,
    ...periodRange(period, useToday()),
    q,
    status,
    billingType,
    source,
    mine: mine || undefined,
    sort: 'created',
    dir: 'desc',
    pageSize: PAGE_SIZE,
  };
  return useCursorList<Charge, ChargesPage & { nextCursor: string | null }>({
    queryKey: ['financial', 'charges', 'list', query],
    fetchPage: async (cursor, signal) => {
      const page = Number(cursor ?? 1);
      const result = await charges.get<ChargesPage>('', { ...query, page }, signal);
      return { ...result, nextCursor: page * PAGE_SIZE < result.total ? String(page + 1) : null };
    },
  });
}

/**
 * O servidor guarda cada leitura por um minuto. Ao puxar a tela, pede uma leitura nova de cada período à vista antes de
 * buscar de novo; se ela falhar, a busca seguinte mostra o motivo.
 */
export async function refreshCharges(
  client: QueryClient,
  accountId: string,
  ranges: { from?: string; to?: string }[],
) {
  const distinct = new Map(ranges.map((range) => [JSON.stringify(range), range]));
  await Promise.allSettled(
    [...distinct.values()].map((range) => charges.get('/summary', { accountId, ...range, fresh: true })),
  );
  await client.refetchQueries({ queryKey: ['financial', 'charges'], type: 'active' });
}

// ---------------------------------------------------------------- uma cobrança

export const chargeKey = (accountId: string, id: string) => ['financial', 'charges', 'item', accountId, id];

export const fromRow = (charge: Charge): ChargeDetail => ({
  charge,
  customer: null,
  history: null,
  items: null,
  links: { view: charge.invoiceUrl, pdf: charge.bankSlipUrl },
  carnet: null,
});

/** Contas sem consulta por cobrança: procura na listagem, primeiro no vencimento que a tela já conhece. */
async function findCharge(
  accountId: string,
  id: string,
  dueDate: string | null | undefined,
  signal: AbortSignal,
) {
  for (const range of dueDate ? [{ from: dueDate, to: dueDate }, {}] : [{}])
    for (let page = 1, pages = 1; page <= pages; page++) {
      const query = { accountId, ...range, page, pageSize: 100, fresh: page === 1 || undefined };
      const { items, total } = await charges.get<ChargesPage>('', query, signal);
      const found = items.find((charge) => charge.id === id);
      if (found) return found;
      pages = Math.ceil(total / 100);
    }
  throw new ApiError(404, 'NOT_FOUND', 'Cobrança não encontrada.');
}

/** Boleto, link de pagamento ou parcela. */
export function useCharge(accountId: string, id: string) {
  const client = useQueryClient();
  const key = chargeKey(accountId, id);
  return useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const known = client.getQueryData<ChargeDetail>(key)?.charge;
      if (!hasPanel(await client.fetchQuery(infoQuery(accountId))))
        return fromRow(await findCharge(accountId, id, known?.dueDate, signal));
      const detail = await charges.get<ChargeDetail>(
        `/${encodeURIComponent(id)}/detail`,
        { accountId },
        signal,
      );
      // O detalhe não traz o contato do Orvya; a linha de onde a pessoa veio, sim.
      return {
        ...detail,
        charge: { ...detail.charge, contactId: detail.charge.contactId ?? known?.contactId ?? null },
      };
    },
  });
}

export const useCarnet = (accountId: string, id: string) =>
  useQuery({
    queryKey: ['financial', 'charges', 'carnet', accountId, id],
    queryFn: ({ signal }) =>
      charges.get<CarnetDetail>(`/carnets/${encodeURIComponent(id)}`, { accountId }, signal),
  });

const chargeHref = (accountId: string, id: string, carnet = false) =>
  `/cobrancas/${encodeURIComponent(id)}?conta=${encodeURIComponent(accountId)}${carnet ? '&tipo=carne' : ''}` as Href;

export const carnetHref = (accountId: string, id: string) => chargeHref(accountId, id, true);

/** Endereço da cobrança, já com o que a lista sabe dela para a tela mostrar enquanto os dados completos chegam. */
export function useChargeHref(accountId: string) {
  const client = useQueryClient();
  return (charge: Charge): Href => {
    if (charge.carnet) return carnetHref(accountId, charge.carnet.id);
    // `updatedAt: 0`: serve para mostrar na hora, e a tela busca a versão atual assim que abre.
    client.setQueryData(chargeKey(accountId, charge.id), fromRow(charge), { updatedAt: 0 });
    return chargeHref(accountId, charge.id);
  };
}

export interface ChargeSource {
  entryId: string;
  billId: string | null;
  pix: string | null;
  /** Linha digitável. */
  line: string | null;
}

/**
 * Lançamento que gerou a cobrança. Os códigos de pagamento ficam nele: as rotas de cobranças não os trazem, e por isso uma
 * cobrança avulsa só tem o link e o boleto em PDF.
 */
export const useChargeSource = (accountId: string, charge: Charge | undefined) =>
  useQuery({
    queryKey: ['financial', 'entries', 'by-charge', accountId, charge?.id, charge?.dueDate],
    queryFn: async ({ signal }): Promise<ChargeSource | null> => {
      const { items } = await api.get<{ items: (Entry & { pixExpiresAt: string | null })[] }>(
        '/financial/entries',
        { accountId, direction: 'IN', q: charge?.customerName, limit: 200 },
        { signal },
      );
      const entry = items.find((item) => item.chargeExternalId === charge?.id);
      if (!entry) return null;
      const codes = codesOf(entry, charge as Charge, Date.now());
      return { entryId: entry.id, billId: entry.billId, ...codes };
    },
    enabled: !!charge?.origin,
  });

export const useContactCharges = (contactId: string) =>
  useQuery({
    queryKey: ['financial', 'charges', 'by-contact', contactId],
    queryFn: ({ signal }) =>
      charges.get<ContactCharges>(`/contacts/${encodeURIComponent(contactId)}`, {}, signal),
  });
