import { SearchBox } from '@orvya/ui';
import { Link } from 'react-router-dom';
import { collectNumberedResults, runIdBatches, settleSelection } from '@/lib/bulkSelection';
import { useAllResultsSelection } from '@/lib/useAllResultsSelection';
import { ErrorCard } from '@/components/ErrorCard';
import { useDebounced } from '@/lib/useDebounced';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BulkBar,
  Button,
  Dropdown,
  EmptyState,
  Field,
  FilterButton,
  FilterPanel,
  Icon,
  IconButton,
  REFRESH_BUTTON,
  Pagination,
  Select,
  Sub,
  Table,
  TableCount,
  useConfirm,
  useToast,
  type ToastId,
  COLUMN_WIDTH,
  type Column,
  type MenuItem,
} from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import {
  CHARGE_BILLING_TYPE_LABEL,
  CHARGE_BILLING_TYPES,
  CHARGE_GROUP_LABEL,
  CHARGE_GROUPS,
  CHARGE_SOURCE_LABEL,
  CHARGE_SOURCES,
  formatBRL,
  type ChargeGroup,
  type ChargeSource,
} from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import {
  BulkChargeActions,
  BulkChargeReview,
  type BulkChargeAction,
  type BulkChargeReviewMode,
} from './BulkChargeActions';
import { date, relative, todayIso, plural } from '@/lib/format';
import {
  PERIOD_LABEL,
  periodRange,
  useChargeProvider,
  useChargeSync,
  type ChargePeriod,
  type ChargeRow,
  type ChargesPage,
} from './api';
import { ChargeFormModal } from './ChargeFormModal';
import {
  carnetStatusBadge,
  chargeStatusBadge,
  EfiDetailModal,
  useChargeActions,
  type EfiView,
  type ReplicateTemplate,
} from './efi/EfiDetailModal';
import { openExternal, whatsAppLink } from './efi/api';
import { InvoiceModal } from './InvoiceModal';
import { SavedViewTabs } from '@/modules/views/SavedViewTabs';
import { hideColumns } from '@/modules/views/ColumnsMenu';
import { useHiddenColumns } from '@/modules/views/useListViews';
import { useUrlFilters } from '@/modules/views/useUrlFilters';
import { openDocumentViewer } from '@/components/document-viewer';
import { LinkContactModal } from './LinkContactModal';
import { MirrorCoverage, MirrorNotice } from './MirrorNotice';
import { LinkEntryModal } from './LinkEntryModal';

export interface ListFilters {
  status: ChargeGroup | 'OTHER' | '';
  billingType: string;
  period: ChargePeriod;
  /** Efí: emitidas pelo Orvya ou fora dele (painel/app da Efí). */
  source: ChargeSource | '';
}
export const EMPTY_LIST_FILTERS: ListFilters = { status: '', billingType: '', period: 'all', source: '' };
const SORT_KEYS = ['name', 'value', 'description', 'billingType', 'dueDate', 'created'] as const;
type SortKey = (typeof SORT_KEYS)[number];
/** Parâmetros da URL que as visões salvas de cobranças guardam. */
const CHARGE_VIEW_KEYS = ['q', 'status', 'billingType', 'period', 'source', 'sort', 'mine'];
/** Colunas que a visão pode esconder (o cliente fica sempre), na tabela de cada provedor. */
const EFI_VIEW_COLUMNS = [
  { key: 'status', label: 'Status' },
  { key: 'parcel', label: 'Parcela' },
  { key: 'dueDate', label: 'Próx. venc.' },
  { key: 'created', label: 'Emissão' },
  { key: 'value', label: 'Valor' },
  { key: 'number', label: 'Nº' },
];
const ASAAS_VIEW_COLUMNS = [
  { key: 'value', label: 'Valor' },
  { key: 'description', label: 'Descrição' },
  { key: 'billingType', label: 'Pagamento' },
  { key: 'dueDate', label: 'Vencimento' },
  { key: 'created', label: 'Emissão' },
];
/** Cobranças que o arquivo de boletos não traz: o provedor não entregou o PDF. */
const unavailableOf = (headers: Headers) =>
  (headers.get('X-Boletos-Indisponiveis') ?? '').split(',').filter(Boolean);
type Sort = { key: SortKey; dir: 'asc' | 'desc' };

const STATUS_ICON: Record<ChargeGroup, 'check-circle' | 'clock' | 'exclamation-circle'> = {
  RECEIVED: 'check-circle',
  CONFIRMED: 'check-circle',
  PENDING: 'clock',
  OVERDUE: 'exclamation-circle',
};
const STATUS_COLOR: Record<ChargeGroup, string> = {
  RECEIVED: 'text-success',
  CONFIRMED: 'text-primary-text',
  PENDING: 'text-warning',
  OVERDUE: 'text-destructive',
};

/** Nome do cliente; vinculado a um contato, abre o cadastro (sem abrir o detalhe da linha). */
/** Nome do cliente, título da linha da lista (peso 500), com o link para o contato quando há um vinculado. */
function CustomerName({ r }: { r: ChargeRow }) {
  if (!r.contactId) return <span className="font-medium">{r.customerName}</span>;
  return (
    <Link
      to={`/app/contacts/${r.contactId}/data`}
      className="font-medium text-foreground no-underline hover:underline"
      onClick={(e) => e.stopPropagation()}
    >
      {r.customerName}
    </Link>
  );
}

/** Bloco 2 — Listagem das cobranças: busca, filtros, ações em lote e ações por cobrança. A emissão (`creating`) é controlada pela página, que tem o botão no cabeçalho. */
export function ChargesList({
  accountId,
  filters,
  onFilters,
  creating,
  setCreating,
  action,
}: {
  accountId: string;
  filters: ListFilters;
  onFilters: (f: ListFilters) => void;
  creating: boolean;
  setCreating: (creating: boolean) => void;
  /** Ação principal ("+" de adicionar cobrança), primeira do grupo da direita na linha da pesquisa. */
  action?: ReactNode;
}) {
  const toast = useToast();
  const perms = usePerms();
  const readOnlyTitle = perms.readOnly ? 'Escritório em modo somente leitura' : undefined;
  const confirm = useConfirm();
  const qc = useQueryClient();
  // Busca, ordenação e a aba "Meus" na URL, com os demais filtros: a visão salva guarda e restaura todos.
  const url = useUrlFilters();
  const { hidden } = useHiddenColumns();
  const urlQ = url.get('q');
  const [q, setQ] = useState(urlQ);
  const dq = useDebounced(q).trim();
  // O espaço digitado no fim fica no campo: na URL a busca vai sem ele.
  useEffect(() => setQ((current) => (current.trim() === urlQ ? current : urlQ)), [urlQ]);
  useEffect(() => {
    if (dq !== urlQ) url.set({ q: dq });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dq]);
  const mine = url.get('mine') === 'true';
  const [sortKey, sortDir] = url.get('sort').split(':');
  const userSort: Sort | null = SORT_KEYS.includes(sortKey as SortKey)
    ? { key: sortKey as SortKey, dir: sortDir === 'asc' ? 'asc' : 'desc' }
    : null;
  const setUserSort = (next: Sort) => url.set({ sort: `${next.key}:${next.dir}` });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(30);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkAction, setBulkAction] = useState<{ action: BulkChargeAction; rows: ChargeRow[] } | null>(null);
  const [bulkReview, setBulkReview] = useState<{ mode: BulkChargeReviewMode; rows: ChargeRow[] } | null>(
    null,
  );
  const [editing, setEditing] = useState<ChargeRow | null>(null);
  const [invoicing, setInvoicing] = useState<ChargeRow | null>(null);
  const [linking, setLinking] = useState<ChargeRow | null>(null);
  const [linkingContact, setLinkingContact] = useState<ChargeRow | null>(null);
  const fresh = useRef(false);
  // NFS-e só quando o provedor da conta emite nota fiscal.
  const provider = useChargeProvider(accountId);
  const providerInfo = provider.data;
  const caps = providerInfo?.capabilities;
  // Emissão ordenável (padrão: mais recente primeiro) quando a API publicada já aceita a ordenação; antes, vencimento.
  const byCreated = !!providerInfo?.listSorts?.includes('created');
  const sort: Sort =
    userSort ?? (byCreated ? { key: 'created', dir: 'desc' } : { key: 'dueDate', dir: 'desc' });
  // Efí: listagem e painel de detalhe no padrão da Efí (carnê agrupado, menu de ações, modal); Asaas segue a tabela atual.
  const efi = providerInfo?.provider === 'EFI';
  const [detail, setDetail] = useState<EfiView | null>(null);
  const [template, setTemplate] = useState<ReplicateTemplate | null>(null);
  const rowActions = useChargeActions(accountId);
  const sync = useChargeSync(accountId, efi);
  const invoices = caps?.invoices ?? true;
  const billingTypes = CHARGE_BILLING_TYPES.filter((t) => caps?.billingTypes?.includes(t) ?? t !== 'CARNET');
  const range = periodRange(filters.period, todayIso());
  const query = {
    accountId,
    ...range,
    status: filters.status || undefined,
    billingType: filters.billingType || undefined,
    source: (efi && filters.source) || undefined,
    q: urlQ || undefined,
    mine: mine || undefined,
    sort: sort.key,
    dir: sort.dir,
  };
  useEffect(() => {
    setPage(1);
    setSelected([]);
  }, [
    accountId,
    filters.status,
    filters.billingType,
    filters.period,
    filters.source,
    urlQ,
    mine,
    sort.key,
    sort.dir,
  ]);

  const list = useQuery({
    queryKey: ['financial', 'charges', 'list', query, page, pageSize],
    queryFn: ({ signal }: { signal: AbortSignal }) => {
      const f = fresh.current;
      fresh.current = false;
      return api.get<ChargesPage>(
        '/financial/charges',
        { ...query, page, pageSize, fresh: f ? 'true' : undefined },
        { signal },
      );
    },
    // Espera o provedor da conta: ele decide a ordenação padrão e a tabela (Efí ou Asaas), sem buscar duas vezes.
    enabled: !!providerInfo,
    placeholderData: keepPreviousData,
    refetchInterval: ({ state }) => (state.data?.mirror?.problem === 'BUSY' ? 15_000 : false),
  });
  const rows = list.data?.items ?? [];
  // A última cobrança da última página saiu (removida ou recebida): volta para a página que ainda existe.
  const lastPage = Math.max(1, Math.ceil((list.data?.total ?? 0) / pageSize));
  useEffect(() => {
    if (list.data && !list.isPlaceholderData && page > lastPage) setPage(lastPage);
  }, [list.data, list.isPlaceholderData, page, lastPage]);
  const allResults = useAllResultsSelection({
    scope: query,
    selected,
    onChange: setSelected,
    loadAll: (signal) =>
      collectNumberedResults(
        (page) => api.get<ChargesPage>('/financial/charges', { ...query, page, pageSize: 100 }, { signal }),
        signal,
      ),
  });
  const selectionRows = useRef(new Map<string, ChargeRow>());
  const selectionScope = JSON.stringify(query);
  const previousScope = useRef(selectionScope);
  if (previousScope.current !== selectionScope) {
    selectionRows.current.clear();
    previousScope.current = selectionScope;
  }
  [...allResults.rows, ...rows].forEach((row) => selectionRows.current.set(row.id, row));
  const byId = selectionRows.current;
  const chosen = selected.map((id) => byId.get(id)).filter((r): r is ChargeRow => !!r);
  const refresh = () => qc.invalidateQueries({ queryKey: ['financial', 'charges'] });

  const removing = (count: number) => (count === 1 ? 'Removendo cobrança' : `Removendo ${count} cobranças`);
  const remove = useMutation({
    mutationFn: async ({ ids, toastId }: { ids: string[]; skipped: string[]; toastId: ToastId }) => {
      if (ids.length === 1)
        return api
          .del(`/financial/charges/${encodeURIComponent(ids[0])}?accountId=${encodeURIComponent(accountId)}`)
          .then(() => ({ removed: 1, failed: [] as { id: string; message: string }[] }));
      const result = await runIdBatches(
        ids,
        50,
        (batch) =>
          api.post<{ removed: number; failed: { id: string; message: string }[] }>(
            '/financial/charges/bulk-delete',
            { accountId, ids: batch },
          ),
        (sent, total) => {
          if (sent < total) toast.loading(`${removing(total)}… ${sent} de ${total}`, { id: toastId });
        },
      );
      return {
        removed: result.results.reduce((n, r) => n + r.removed, 0),
        failed: [
          ...result.failed.map((id) => ({ id, message: 'Não foi possível remover. Tente novamente.' })),
          ...result.results.flatMap((r) => r.failed),
        ],
      };
    },
    onSuccess: (r, variables) => {
      const id = variables.toastId;
      const failed = r.failed.length;
      if (!failed)
        toast.success(r.removed === 1 ? 'Cobrança removida.' : `${r.removed} cobranças removidas.`, { id });
      else if (r.removed)
        toast.warning(
          `${plural(r.removed, 'cobrança removida', 'cobranças removidas')}; ${plural(failed, 'não pôde ser removida', 'não puderam ser removidas')}.`,
          { id, description: r.failed[0].message },
        );
      else
        toast.error(
          failed === 1
            ? 'A cobrança não pôde ser removida.'
            : `Nenhuma das ${failed} cobranças pôde ser removida.`,
          {
            id,
            description: r.failed[0].message,
            retry: () => startRemove(variables.ids, variables.skipped),
          },
        );
      const kept = [...variables.skipped, ...r.failed.map((item) => item.id)];
      setSelected(settleSelection([...variables.ids, ...variables.skipped], kept));
      refresh();
    },
    onError: (e, variables) => toast.error(errorMessage(e), { id: variables.toastId }),
  });
  const startRemove = (ids: string[], skipped: string[]) =>
    remove.mutate({ ids, skipped, toastId: toast.loading(`${removing(ids.length)}…`) });

  const askRemove = async (items: ChargeRow[]) => {
    if (perms.readOnly || remove.isPending) return;
    const removable = items.filter((r) => r.removable);
    if (!removable.length)
      return toast.error('Somente cobranças aguardando pagamento ou vencidas podem ser removidas.');
    const one = removable.length === 1 ? removable[0] : null;
    const ok = await confirm({
      title:
        one?.kind === 'CARNET'
          ? 'Cancelar este carnê?'
          : one
            ? 'Remover esta cobrança?'
            : `Remover ${removable.length} cobranças?`,
      message:
        one?.kind === 'CARNET'
          ? `${one.customerName} — ${formatBRL(one.value)}. As parcelas em aberto do carnê serão canceladas no provedor; parcelas pagas não mudam.`
          : one
            ? `${one.customerName} — ${formatBRL(one.value)} com vencimento em ${date(one.dueDate)}. A cobrança será cancelada no provedor${one.installmentNumber ? ' (somente esta parcela)' : ''}${one.origin ? ' e o lançamento de origem deixará de ter boleto' : ''}.`
            : `As cobranças serão canceladas no provedor.${items.length > removable.length ? ` ${plural(items.length - removable.length, 'selecionada, já paga ou encerrada, não será alterada', 'selecionadas, já pagas ou encerradas, não serão alteradas')}.` : ''}`,
      danger: true,
      confirmLabel: 'Remover',
    });
    if (ok)
      startRemove(
        removable.map((r) => r.id),
        items.filter((row) => !row.removable).map((row) => row.id),
      );
  };

  /** Boletos que o provedor não entregou (o arquivo sai com os demais): quantos são e de quem. */
  const missingBoletos = (ids: string[]) => {
    const names = [...new Set(ids.map((id) => byId.get(id)?.customerName).filter(Boolean))];
    const more = names.length > 3 ? ` e mais ${names.length - 3}` : '';
    return {
      message: plural(ids.length, 'boleto ficou fora do arquivo', 'boletos ficaram fora do arquivo') + '.',
      description: `${names.length ? `${names.slice(0, 3).join(', ')}${more}. ` : ''}O provedor não entregou o PDF. Tente de novo em alguns minutos.`,
    };
  };

  /** Mais de 50 boletos: lotes sequenciais com um único aviso agregado e andamento real. */
  const boletoBatches = async (eligible: ChargeRow[], mode: 'print' | 'download', retry: () => void) => {
    const total = eligible.length;
    const running = `${mode === 'print' ? 'Gerando' : 'Baixando'} os boletos de ${total} cobranças`;
    const toastId = toast.loading(`${running}…`);
    let batchNumber = 0;
    let firstError: unknown;
    const missingIds: string[] = [];
    const result = await runIdBatches(
      eligible.map((r) => r.id),
      50,
      async (batch) => {
        const params = { accountId, ids: batch.join(',') };
        batchNumber++;
        try {
          const read = (headers: Headers) => missingIds.push(...unavailableOf(headers));
          if (mode === 'print') await api.openPdf('/financial/charges/boletos', params, read);
          else await api.download('/financial/charges/boletos', params, `boletos-${batchNumber}.pdf`, read);
        } catch (error) {
          firstError ??= error;
          throw error;
        }
      },
      (done, count) => {
        if (done < count) toast.loading(`${running}… ${done} de ${count}`, { id: toastId });
      },
    );
    const failed = result.failed.length;
    const missing = missingIds.length ? missingBoletos(missingIds) : null;
    const doneLabel = mode === 'print' ? 'gerados' : 'baixados';
    if (!failed && missing) toast.warning(missing.message, { id: toastId, description: missing.description });
    else if (!failed) toast.success(`Boletos de ${total} cobranças ${doneLabel}.`, { id: toastId });
    else if (failed < total)
      toast.warning(
        `Boletos de ${total - failed} de ${total} cobranças ${doneLabel}; ${plural(failed, 'cobrança ficou', 'cobranças ficaram')} sem boleto.`,
        {
          id: toastId,
          description: [errorMessage(firstError), missing && `Além disso, ${missing.message}`]
            .filter(Boolean)
            .join(' '),
        },
      );
    else
      toast.error(`Não foi possível ${mode === 'print' ? 'gerar' : 'baixar'} os boletos.`, {
        id: toastId,
        description: errorMessage(firstError),
        retry,
      });
  };

  const boletos = (items: ChargeRow[], mode: 'print' | 'download') => {
    const eligible = items.filter((r) => r.printable);
    if (eligible.length > 50) {
      void boletoBatches(eligible, mode, () => boletos(items, mode));
      return;
    }
    const printable = items.filter((r) => r.printable);
    if (!printable.length) return toast.error('Nenhuma das cobranças selecionadas possui boleto em aberto.');
    const params = { accountId, ids: printable.map((r) => r.id).join(',') };
    // Os boletos abrem no visualizador em tela cheia, sem sair da tela, com Imprimir, Baixar e "Abrir em nova aba" (o PDF
    // `inline` da própria API, que o leitor do navegador mostra) no cabeçalho (17/12/2026; antes, direto numa nova aba).
    if (mode === 'print')
      return openDocumentViewer({
        name: printable.length === 1 && printable[0].kind !== 'CARNET' ? 'boleto.pdf' : 'boletos.pdf',
        load: (signal) =>
          api.file('/financial/charges/boletos', params, 'boletos.pdf', signal, (headers) => {
            const ids = unavailableOf(headers);
            if (!ids.length) return;
            const { message, description } = missingBoletos(ids);
            toast.warning(message, { description });
          }),
        tabUrl: `/api/v1/financial/charges/boletos?${new URLSearchParams(params)}`,
      });
    const loading = printable.length === 1 ? 'Gerando o boleto…' : 'Gerando os boletos…';
    let missing: string[] = [];
    const download = api.download('/financial/charges/boletos', params, 'boletos.pdf', (headers) => {
      missing = unavailableOf(headers);
    });
    toast
      .promise(download, {
        loading,
        success: () =>
          missing.length ? { tone: 'warning', ...missingBoletos(missing) } : 'Boletos baixados.',
      })
      .catch(() => undefined);
  };

  const runSync = () => {
    if (sync.run.isPending) return;
    toast
      .promise(sync.run.mutateAsync(), {
        loading: 'Sincronizando com a Efí…',
        success: (r) =>
          r.busy
            ? {
                tone: 'info',
                message: 'Outra sincronização com a Efí já está em andamento.',
                description: 'Aguarde um minuto e sincronize de novo para ver as mudanças.',
              }
            : r.written
              ? `Sincronizado: ${plural(r.written, 'cobrança atualizada', 'cobranças atualizadas')}.`
              : 'Sincronizado: nenhuma mudança na Efí.',
      })
      .catch(() => undefined);
  };

  const openDetail = (r: ChargeRow) =>
    setDetail(
      r.kind === 'CARNET' && r.carnet ? { type: 'carnet', id: r.carnet.id } : { type: 'charge', id: r.id },
    );
  // Vínculo com o cadastro de contatos (pagador × contatos com o mesmo CPF/CNPJ, duplicidade e cadastro do pagador),
  // quando a API publicada já o oferece (`contactLinks`).
  const contactLinks = !!providerInfo?.contactLinks;
  const unlinked = (r: ChargeRow) => contactLinks && !r.contactId;
  const contactLabel = (r: ChargeRow) =>
    r.contactId ? 'Trocar o contato vinculado' : 'Vincular ao cadastro de contatos';
  const contactItem = (r: ChargeRow) => ({
    label: contactLabel(r),
    icon: <Icon name="user" />,
    hidden: perms.readOnly || !contactLinks,
    onClick: () => setLinkingContact(r),
  });
  const efiColumns = [
    {
      key: 'name',
      header: 'Cliente',
      sortable: true,
      render: (r: ChargeRow) => {
        const notes = [
          r.origin
            ? r.origin === 'bill'
              ? 'Gerada por fatura'
              : 'Gerada por lançamento'
            : r.source === 'PROVIDER'
              ? 'Emitida fora do Orvya'
              : null,
          unlinked(r) ? 'Sem contato vinculado' : null,
        ].filter(Boolean);
        return (
          <span className="min-w-0">
            <CustomerName r={r} />
            {notes.length > 0 && <Sub>{notes.join(' · ')}</Sub>}
          </span>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      width: COLUMN_WIDTH.status,
      render: (r: ChargeRow) =>
        r.kind === 'CARNET' ? carnetStatusBadge(r.status, r.statusLabel) : chargeStatusBadge(r),
    },
    {
      key: 'parcel',
      header: 'Parcela',
      width: COLUMN_WIDTH.short,
      render: (r: ChargeRow) => (r.carnet ? `${r.carnet.paid}/${r.carnet.parcels}` : '—'),
    },
    {
      key: 'dueDate',
      header: 'Próx. venc.',
      width: COLUMN_WIDTH.date,
      sortable: true,
      render: (r: ChargeRow) => <span className="whitespace-nowrap">{date(r.dueDate)}</span>,
    },
    {
      key: 'created',
      header: 'Emissão',
      width: COLUMN_WIDTH.date,
      sortable: byCreated,
      render: (r: ChargeRow) => <span className="whitespace-nowrap">{date(r.dateCreated)}</span>,
    },
    {
      key: 'value',
      header: 'Valor',
      width: COLUMN_WIDTH.money,
      sortable: true,
      render: (r: ChargeRow) => (
        <span className="tabular-nums">
          <span className="whitespace-nowrap">{formatBRL(r.value)}</span>
          {/* Carnê com só parte das parcelas no período ou na situação filtrada: quanto dele entra no total. */}
          {r.carnet?.matchedValue && r.carnet.matchedCount !== r.carnet.parcels && (
            <Sub>{formatBRL(r.carnet.matchedValue)} no filtro</Sub>
          )}
        </span>
      ),
    },
    {
      key: 'number',
      header: 'Nº',
      width: COLUMN_WIDTH.short,
      render: (r: ChargeRow) => (
        <span className="text-muted-foreground">{r.carnet ? r.carnet.id : r.id}</span>
      ),
    },
  ];
  const efiMenu = (r: ChargeRow) => {
    if (r.kind !== 'CARNET' || !r.carnet) {
      const items = rowActions.items(r, { view: r.invoiceUrl, pdf: r.bankSlipUrl }, null, {
        detail: () => openDetail(r),
      });
      const link =
        !perms.readOnly &&
        r.source === 'PROVIDER' &&
        !r.installment &&
        (r.removable || r.group === 'RECEIVED' || r.group === 'CONFIRMED')
          ? [{ label: 'Vincular a lançamento', icon: <Icon name="link" />, onClick: () => setLinking(r) }]
          : [];
      return [
        ...items.slice(0, 4),
        {
          label: 'Imprimir',
          icon: <Icon name="print" />,
          disabled: !r.printable,
          onClick: () => boletos([r], 'print'),
        },
        ...link,
        contactItem(r),
        ...items.slice(4),
      ];
    }
    const share = `Olá! Segue o carnê de pagamento (${formatBRL(r.value)}): ${r.invoiceUrl ?? ''}`;
    return [
      { label: 'Visualizar carnê', icon: <Icon name="external-link" />, onClick: () => openDetail(r) },
      { label: 'Detalhar', icon: <Icon name="search" />, onClick: () => openDetail(r) },
      {
        label: 'Baixar PDF',
        icon: <Icon name="file-alt" />,
        disabled: !r.printable,
        onClick: () => boletos([r], 'download'),
      },
      {
        label: 'Imprimir',
        icon: <Icon name="print" />,
        disabled: !r.printable,
        onClick: () => boletos([r], 'print'),
      },
      contactItem(r),
      { separator: true },
      {
        label: 'Replicar carnê',
        icon: <Icon name="copy" />,
        hidden: perms.readOnly,
        onClick: () => (
          setTemplate({
            billingType: 'CARNET',
            value: r.value,
            installmentCount: r.carnet!.parcels,
            description: r.description,
          }),
          setCreating(true)
        ),
      },
      {
        label: 'Cancelar carnê',
        icon: <Icon name="times-circle" />,
        danger: true,
        hidden: perms.readOnly || !r.removable,
        onClick: () => askRemove([r]),
      },
      { separator: true },
      { group: 'Compartilhar' },
      {
        label: 'Enviar por e-mail',
        icon: <Icon name="envelope" />,
        hidden: perms.readOnly || !r.removable,
        onClick: () =>
          rowActions.setEmailFor({
            path: `/financial/charges/carnets/${encodeURIComponent(r.carnet!.id)}/resend`,
            email: r.customerEmail,
          }),
      },
      {
        label: 'Compartilhar por WhatsApp',
        icon: <Icon name="comment-alt" />,
        disabled: !r.invoiceUrl,
        onClick: () => openExternal(whatsAppLink(null, share)),
      },
    ];
  };

  const data = list.data;
  // Sem nenhuma cobrança (e sem busca/filtros), o empty state traz a única ação de criar.
  const firstEmpty =
    !!data &&
    data.existing === 0 &&
    !dq &&
    !mine &&
    !filters.status &&
    !filters.billingType &&
    !filters.source &&
    filters.period === EMPTY_LIST_FILTERS.period;
  const canLink = (row: ChargeRow) =>
    row.source === 'PROVIDER' &&
    !row.installment &&
    row.kind !== 'CARNET' &&
    (row.removable || row.group === 'RECEIVED' || row.group === 'CONFIRMED');
  const startReview = (
    mode: BulkChargeReviewMode,
    from: ChargeRow[],
    eligible: (row: ChargeRow) => boolean,
  ) => {
    const candidates = from.filter(eligible);
    const count = from === chosen ? selected.length : from.length;
    if (!candidates.length || perms.readOnly) return;
    if (candidates.length < count)
      toast.info(
        `${plural(count - candidates.length, 'cobrança não aceita esta ação e continuará selecionada', 'cobranças não aceitam esta ação e continuarão selecionadas')}.`,
      );
    setBulkReview({ mode, rows: [...candidates] });
  };
  /** Ações em lote sobre `list`: as selecionadas ou, com `one` (botão direito), só a cobrança clicada. */
  const chargeActions = (list: ChargeRow[], one = false): MenuItem[] => [
    {
      label: one ? 'Editar cobrança' : 'Editar cobranças',
      icon: <Icon name="pen-to-square" />,
      hidden: efi,
      disabled: !list.some((row) => row.editable),
      onClick: () => startReview('EDIT', list, (row) => row.editable),
    },
    {
      label: one ? 'Alterar vencimento' : 'Alterar vencimentos',
      icon: <Icon name="calendar-alt" />,
      disabled: !list.some((row) => row.removable && row.kind !== 'CARNET'),
      onClick: () => setBulkAction({ action: 'DUE_DATE', rows: [...list] }),
    },
    {
      label: one ? 'Emitir ou consultar nota fiscal' : 'Emitir ou consultar notas fiscais',
      icon: <Icon name="receipt" />,
      hidden: !invoices,
      onClick: () => startReview('INVOICE', list, () => true),
    },
    {
      label: one ? 'Marcar como paga' : 'Marcar como pagas',
      icon: <Icon name="check-circle" />,
      hidden: !efi,
      disabled: !list.some((row) => row.removable && row.kind !== 'CARNET'),
      onClick: () => setBulkAction({ action: 'SETTLE', rows: [...list] }),
    },
    {
      label: 'Adicionar anotação',
      icon: <Icon name="pen-to-square" />,
      hidden: !efi,
      onClick: () => setBulkAction({ action: 'NOTE', rows: [...list] }),
    },
    {
      label: 'Enviar por e-mail',
      icon: <Icon name="envelope" />,
      hidden: !efi,
      disabled: !list.some((row) => row.removable),
      onClick: () => setBulkAction({ action: 'EMAIL', rows: [...list] }),
    },
    {
      label: 'Compartilhar por WhatsApp',
      icon: <Icon name="comment-alt" />,
      onClick: () => setBulkAction({ action: 'SHARE', rows: [...list] }),
    },
    {
      label: one ? 'Replicar carnê' : 'Replicar carnês',
      icon: <Icon name="copy" />,
      hidden: !efi,
      disabled: !list.some((row) => row.kind === 'CARNET'),
      onClick: () => startReview('REPLICATE', list, (row) => row.kind === 'CARNET'),
    },
    {
      label: one ? 'Vincular a lançamento' : 'Vincular a lançamentos',
      icon: <Icon name="link" />,
      hidden: !efi,
      disabled: !list.some(canLink),
      onClick: () => startReview('LINK', list, canLink),
    },
    { separator: true },
    {
      label: one ? 'Imprimir boleto' : 'Imprimir boletos',
      icon: <Icon name="print" />,
      disabled: !list.some((r) => r.printable),
      onClick: () => boletos(list, 'print'),
    },
    {
      label: one ? 'Baixar boleto' : 'Baixar boletos',
      icon: <Icon name="cloud-download" />,
      disabled: !list.some((r) => r.printable),
      onClick: () => boletos(list, 'download'),
    },
    { separator: true },
    {
      label: !one ? 'Remover cobranças' : list[0].kind === 'CARNET' ? 'Cancelar carnê' : 'Remover cobrança',
      icon: <Icon name="trash-alt" />,
      danger: true,
      disabled: !list.some((r) => r.removable),
      onClick: () => askRemove(list),
    },
  ];
  // Sem saber o provedor, a lista mostraria a tabela e as ações do outro.
  if (provider.isError && !providerInfo)
    return (
      <ErrorCard
        title="Não foi possível consultar a conta de cobrança."
        error={provider.error}
        onRetry={() => void provider.refetch()}
      />
    );
  return (
    // Sem o quadro (Card) em volta: busca, filtros e lista ficam soltos na página, como nas outras listas.
    <>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            {/* Filtros antes da pesquisa, como nas outras listas (16/12/2026). */}
            <ListFiltersButton
              value={filters}
              onChange={onFilters}
              billingTypes={billingTypes}
              sources={efi}
            />
            <SearchBox inputLabel="Buscar cobranças" value={q} onChange={(value) => setQ(value)} />
            {efi ? (
              // A última sincronização fica na dica do botão; o andamento e o resultado vêm no aviso (toast).
              <IconButton
                label="Sincronizar com a Efí"
                className={REFRESH_BUTTON}
                title={
                  readOnlyTitle ??
                  `Sincronizar com a Efí · ${sync.status.data?.syncedAt ? `sincronizado ${relative(sync.status.data.syncedAt)}` : 'ainda não sincronizado'}`
                }
                variant="ghost"
                disabled={perms.readOnly || sync.run.isPending}
                onClick={runSync}
              >
                <Icon
                  name="sync-alt"
                  className={sync.run.isPending ? 'animate-spin motion-reduce:animate-none' : undefined}
                />
              </IconButton>
            ) : (
              <IconButton
                label="Atualizar com o provedor"
                variant="ghost"
                className={REFRESH_BUTTON}
                onClick={() => {
                  fresh.current = true;
                  refresh();
                }}
              >
                <Icon name="sync-alt" />
              </IconButton>
            )}
            <SavedViewTabs
              inline
              primaryAction={action}
              module="CHARGES"
              keys={CHARGE_VIEW_KEYS}
              columns={efi ? EFI_VIEW_COLUMNS : ASAAS_VIEW_COLUMNS}
              defaults={[
                { id: 'all', label: 'Todas as cobranças', params: {} },
                { id: 'mine', label: 'Minhas cobranças', params: { mine: 'true' } },
              ]}
            />
          </div>
        </div>

        <BulkBar
          count={selected.length}
          onClear={() => setSelected([])}
          total={list.data?.total ?? 0}
          onSelectAll={allResults.selectAll}
          selectingAll={allResults.loading}
          disabled={remove.isPending || !!bulkAction || !!bulkReview || perms.readOnly}
          actions={chargeActions(chosen)}
        />
        <MirrorNotice
          mirror={data?.mirror}
          action={
            <Button
              variant="outline"
              size="sm"
              disabled={perms.readOnly || sync.run.isPending}
              title={readOnlyTitle}
              onClick={runSync}
            >
              Sincronizar agora
            </Button>
          }
        />
        <Table
          caption="Cobranças"
          rowKey={(r) => r.id}
          rows={rows}
          selectable={!perms.readOnly}
          selected={selected}
          onSelectedChange={setSelected}
          selectingAllResults={allResults.loading}
          contextMenu={perms.readOnly ? undefined : (r) => (remove.isPending ? [] : chargeActions([r], true))}
          loading={!list.data && !list.isError ? true : list.isPlaceholderData}
          error={list.isError ? <ErrorCard error={list.error} onRetry={() => list.refetch()} /> : undefined}
          sort={sort}
          onSort={(s) => setUserSort({ key: s.key as SortKey, dir: s.dir })}
          getRowLabel={(r) => `${r.customerName}, ${formatBRL(r.value)}, vencimento ${date(r.dueDate)}`}
          onRowClick={efi ? openDetail : undefined}
          columns={hideColumns<Column<ChargeRow>>(
            efi
              ? efiColumns
              : [
                  // Larguras (14/12/2026): o Nome fica com o espaço que sobra e nunca menos de 144 px (antes, espremido
                  // pela Descrição e pelos cabeçalhos longos, quebrava letra por letra a 1440 px); a Descrição fica com
                  // 16% e corta o texto com reticências, sem impor largura mínima.
                  {
                    key: 'name',
                    header: 'Nome',
                    sortable: true,
                    render: (r) => (
                      <span className="flex min-w-36 items-start gap-2">
                        <Icon
                          name="user"
                          size="sm"
                          className={cn(
                            'mt-0.5 shrink-0',
                            r.group ? STATUS_COLOR[r.group] : 'text-muted-foreground',
                          )}
                        />
                        <span className="min-w-0">
                          <CustomerName r={r} />
                          {(r.customerEmail || unlinked(r)) && (
                            <Sub>
                              {[r.customerEmail, unlinked(r) ? 'Sem contato vinculado' : null]
                                .filter(Boolean)
                                .join(' · ')}
                            </Sub>
                          )}
                        </span>
                      </span>
                    ),
                  },
                  {
                    key: 'value',
                    header: 'Valor',
                    width: COLUMN_WIDTH.money,
                    sortable: true,
                    render: (r) => (
                      <span className="whitespace-nowrap tabular-nums">{formatBRL(r.value)}</span>
                    ),
                  },
                  {
                    key: 'description',
                    header: 'Descrição',
                    width: '16%',
                    sortable: true,
                    render: (r) => (
                      <span
                        className="block truncate [contain:inline-size]"
                        title={r.description ?? undefined}
                      >
                        {r.description || '—'}
                        {r.origin && (
                          <Sub>{r.origin === 'bill' ? 'Gerada por fatura' : 'Gerada por lançamento'}</Sub>
                        )}
                      </span>
                    ),
                  },
                  {
                    key: 'billingType',
                    header: 'Pagamento',
                    width: COLUMN_WIDTH.short,
                    sortable: true,
                    render: (r) => r.billingTypeLabel,
                  },
                  {
                    key: 'dueDate',
                    header: 'Vencimento',
                    width: COLUMN_WIDTH.date,
                    sortable: true,
                    render: (r) => (
                      <span className="flex items-center gap-2 whitespace-nowrap">
                        {date(r.dueDate)}
                        <Icon
                          name={r.group ? STATUS_ICON[r.group] : 'info-circle'}
                          size="sm"
                          className={r.group ? STATUS_COLOR[r.group] : 'text-muted-foreground'}
                          aria-label={r.statusLabel}
                        />
                        {r.paymentDate && r.group && ['RECEIVED', 'CONFIRMED'].includes(r.group) && (
                          <span className="sr-only">pago em {date(r.paymentDate)}</span>
                        )}
                      </span>
                    ),
                  },
                  // Emissão da cobrança (no parcelamento, a mesma em todas as parcelas do acordo), como na listagem da Efí.
                  {
                    key: 'created',
                    header: 'Emissão',
                    width: COLUMN_WIDTH.date,
                    sortable: byCreated,
                    hideBelow: 'lg',
                    render: (r) => <span className="whitespace-nowrap">{date(r.dateCreated)}</span>,
                  },
                ],
            hidden,
          )}
          actions={(r) =>
            efi ? (
              <Dropdown
                align="end"
                items={efiMenu(r)}
                trigger={(p) => (
                  <IconButton
                    label={`Ações de ${r.customerName}`}
                    variant="ghost"
                    size="icon-sm"
                    {...p}
                    onClick={(e?: unknown) => {
                      (e as { stopPropagation?: () => void } | undefined)?.stopPropagation?.();
                      p.onClick();
                    }}
                  >
                    <Icon name="ellipsis-v" />
                  </IconButton>
                )}
              />
            ) : (
              <>
                {!perms.readOnly && contactLinks && (
                  <IconButton
                    label={contactLabel(r)}
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setLinkingContact(r)}
                  >
                    <Icon name="user" />
                  </IconButton>
                )}
                {invoices && (
                  <IconButton
                    label={
                      r.invoice
                        ? `Nota fiscal: ${r.invoice.number ? `nº ${r.invoice.number}` : r.invoice.status === 'SCHEDULED' ? 'agendada' : 'ver situação'}`
                        : 'Emitir nota fiscal'
                    }
                    variant="ghost"
                    size="icon-sm"
                    disabled={perms.readOnly && !r.invoice}
                    title={readOnlyTitle}
                    onClick={() => setInvoicing(r)}
                    className={
                      r.invoice && !['CANCELED', 'ERROR'].includes(r.invoice.status)
                        ? 'text-primary-text'
                        : undefined
                    }
                  >
                    <Icon name="receipt" />
                  </IconButton>
                )}
                <IconButton
                  label={
                    r.editable
                      ? 'Editar cobrança'
                      : r.origin
                        ? 'Edite pelo lançamento ou fatura de origem'
                        : 'Somente cobranças em aberto podem ser editadas'
                  }
                  variant="ghost"
                  size="icon-sm"
                  disabled={perms.readOnly || !r.editable}
                  title={readOnlyTitle}
                  onClick={() => setEditing(r)}
                >
                  <Icon name="edit" />
                </IconButton>
                <IconButton
                  label={r.printable ? 'Imprimir boleto' : 'Boleto indisponível'}
                  variant="ghost"
                  size="icon-sm"
                  disabled={!r.printable}
                  onClick={() => boletos([r], 'print')}
                >
                  <Icon name="print" />
                </IconButton>
                <IconButton
                  label={
                    r.removable ? 'Remover cobrança' : 'Cobranças pagas ou encerradas não podem ser removidas'
                  }
                  variant="ghost"
                  size="icon-sm"
                  disabled={perms.readOnly || !r.removable}
                  title={readOnlyTitle}
                  onClick={() => askRemove([r])}
                >
                  <Icon name="trash-alt" />
                </IconButton>
              </>
            )
          }
          empty={
            firstEmpty ? (
              <EmptyState
                compact
                illustration="charges"
                title="Nenhuma cobrança emitida"
                action={
                  <Button
                    icon={<Icon name="plus" />}
                    disabled={perms.readOnly}
                    title={readOnlyTitle}
                    onClick={() => setCreating(true)}
                  >
                    Adicionar cobrança
                  </Button>
                }
              />
            ) : (
              <EmptyState compact filtered title="Nenhuma cobrança encontrada" />
            )
          }
        />
        {data && <MirrorCoverage mirror={data.mirror} from={range.from} />}
        {data && data.total > 0 && (
          <>
            <TableCount>
              {data.chargeCount && data.chargeCount !== data.total
                ? `${plural(data.chargeCount, 'cobrança', 'cobranças')} em ${plural(data.total, 'linha', 'linhas')}`
                : plural(data.total, 'cobrança', 'cobranças')}{' '}
              · {formatBRL(data.totalValue)}
            </TableCount>
            <Pagination
              page={page}
              pageSize={pageSize}
              total={data.total}
              onPage={setPage}
              onPageSize={(s) => (setPageSize(s), setPage(1))}
            />
          </>
        )}
      </div>
      {creating && (
        <ChargeFormModal
          accountId={accountId}
          template={template}
          onClose={() => (setCreating(false), setTemplate(null))}
          // Carnê e parcelamento devolvem a 1ª parcela: `carnet:<id>` abre todas.
          onSaved={(c, print) =>
            print &&
            boletos([c.installment ? { ...c, id: `carnet:${c.installment}`, kind: 'CARNET' } : c], 'print')
          }
        />
      )}
      {editing && <ChargeFormModal accountId={accountId} charge={editing} onClose={() => setEditing(null)} />}
      {invoicing && (
        <InvoiceModal accountId={accountId} charge={invoicing} onClose={() => setInvoicing(null)} />
      )}
      {linking && <LinkEntryModal accountId={accountId} charge={linking} onClose={() => setLinking(null)} />}
      <LinkContactModal
        accountId={accountId}
        charge={linkingContact}
        onClose={() => setLinkingContact(null)}
      />
      {detail && (
        <EfiDetailModal
          accountId={accountId}
          initial={detail}
          onClose={() => setDetail(null)}
          onReplicate={(t) => (setDetail(null), setTemplate(t), setCreating(true))}
        />
      )}
      {rowActions.dialogs}
      {!perms.readOnly && bulkAction && (
        <BulkChargeActions
          key={bulkAction.action}
          accountId={accountId}
          rows={bulkAction.rows}
          action={bulkAction.action}
          onClose={() => setBulkAction(null)}
          onDone={(failed) => {
            setSelected(
              settleSelection(
                bulkAction.rows.map((row) => row.id),
                failed,
              ),
            );
            refresh();
          }}
        />
      )}
      {!perms.readOnly && bulkReview && (
        <BulkChargeReview
          accountId={accountId}
          rows={bulkReview.rows}
          mode={bulkReview.mode}
          onClose={() => setBulkReview(null)}
          onProcessed={(id) => setSelected((current) => current.filter((item) => item !== id))}
        />
      )}
    </>
  );
}

/** Filtros das cobranças no botão único da página ("Filtrar (n)"), com o painel próprio de campos. */
function ListFiltersButton({
  value,
  onChange,
  billingTypes,
  sources,
}: {
  value: ListFilters;
  onChange: (f: ListFilters) => void;
  billingTypes: readonly string[];
  sources: boolean;
}) {
  const active = [
    value.status,
    value.billingType,
    value.period !== 'all' ? value.period : '',
    sources ? value.source : '',
  ].filter(Boolean).length;
  return (
    <FilterButton title="Filtros das cobranças" count={active}>
      {(close) => (
        <ListFiltersPanel
          value={value}
          active={active}
          billingTypes={billingTypes}
          sources={sources}
          onCancel={close}
          onApply={(next) => {
            onChange(next);
            close();
          }}
        />
      )}
    </FilterButton>
  );
}

function ListFiltersPanel({
  value,
  active,
  onApply,
  onCancel,
  billingTypes,
  sources,
}: {
  value: ListFilters;
  active: number;
  onApply: (f: ListFilters) => void;
  onCancel: () => void;
  billingTypes: readonly string[];
  sources: boolean;
}) {
  const [draft, setDraft] = useState(value);
  return (
    <FilterPanel className="w-[560px]" onCancel={onCancel} onApply={() => onApply(draft)}>
      <div className="grid grid-cols-2 items-start gap-3 max-sm:grid-cols-1">
        <Field label="Situação" htmlFor="chf-status">
          <Select
            id="chf-status"
            value={draft.status}
            onChange={(e) => setDraft({ ...draft, status: e.target.value as ListFilters['status'] })}
            options={[
              { value: '', label: 'Todas as situações' },
              ...CHARGE_GROUPS.map((g) => ({ value: g, label: CHARGE_GROUP_LABEL[g] })),
              { value: 'OTHER', label: 'Estornadas e outras' },
            ]}
          />
        </Field>
        <Field label="Forma de pagamento" htmlFor="chf-type">
          <Select
            id="chf-type"
            value={draft.billingType}
            onChange={(e) => setDraft({ ...draft, billingType: e.target.value })}
            options={[
              { value: '', label: 'Todas as formas' },
              ...billingTypes.map((t) => ({ value: t, label: CHARGE_BILLING_TYPE_LABEL[t] })),
            ]}
          />
        </Field>
        <Field label="Vencimento" htmlFor="chf-period">
          <Select
            id="chf-period"
            value={draft.period}
            onChange={(e) => setDraft({ ...draft, period: e.target.value as ChargePeriod })}
            options={(Object.keys(PERIOD_LABEL) as ChargePeriod[]).map((p) => ({
              value: p,
              label: PERIOD_LABEL[p],
            }))}
          />
        </Field>
        {sources && (
          <Field label="Origem" htmlFor="chf-source">
            <Select
              id="chf-source"
              value={draft.source}
              onChange={(e) => setDraft({ ...draft, source: e.target.value as ListFilters['source'] })}
              options={[
                { value: '', label: 'Todas as origens' },
                ...CHARGE_SOURCES.map((s) => ({ value: s, label: CHARGE_SOURCE_LABEL[s] })),
              ]}
            />
          </Field>
        )}
      </div>
      {active > 0 && (
        <Button
          variant="link"
          size="sm"
          className="self-start px-0"
          onClick={() => onApply(EMPTY_LIST_FILTERS)}
        >
          Limpar filtros
        </Button>
      )}
    </FilterPanel>
  );
}
