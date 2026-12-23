import { SearchBox } from '@orvya/ui';
import { useUrlState } from '@/lib/useUrlState';
import { collectCursorResults } from '@/lib/bulkSelection';
import { usePerms } from '@/lib/auth';
import { BulkTable as Table } from '@/components/BulkTable';
import { ErrorCard } from '@/components/ErrorCard';
import { useDebounced } from '@/lib/useDebounced';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { usePagedQuery } from '@/lib/usePagedQuery';
import {
  Icon,
  Badge,
  EmptyState,
  FilterButton,
  FilterChips,
  IconButton,
  Kpi,
  KpiRow,
  Pagination,
  Sub,
  useConfirm,
  useToast,
  COLUMN_WIDTH,
  type FilterGroup,
} from '@orvya/ui';
import { formatBRL } from '@orvya/shared';
import { useQuickAdd } from '@/app/quickAdd';
import { api, errorMessage } from '@/lib/api';
import { date, todayIso } from '@/lib/format';
import {
  ENTRY_STATUS_LABEL,
  paidValue,
  useAccounts,
  useCategories,
  useCostCenters,
  type ChargeResult,
  type Entry,
  type EntriesPage,
} from './api';
import { ChargeResultModal, chargeFromRecord, chargeStatusLabel } from './ChargeResult';
import { DeleteScopeDialog, MonthNav, monthBounds, SettleDialog } from './common';
import { AddEntryMenu } from './FinancialPage';
import { financialTotals } from './financialTotals';

const TONE = { settled: 'success', pending: 'warning', overdue: 'danger' } as const;

/** Lançamentos: filtros, tabela, baixa e totais do período (doc 01 §3.12). */
export default function EntriesTab() {
  const perms = usePerms();
  const [bulkSettle, setBulkSettle] = useState<{
    finish: (value: { date: string; accountId: string | null } | null) => void;
  } | null>(null);
  const quickAdd = useQuickAdd();
  const [, setSearchParams] = useSearchParams();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const accounts = useAccounts();
  const categories = useCategories();
  const centers = useCostCenters();
  const [month, setMonth] = useUrlState('month', todayIso().slice(0, 7), (value): value is string =>
    /^\d{4}-(0[1-9]|1[0-2])$/.test(value),
  );
  const [q, setQ] = useUrlState('q', '');
  const [accountId, setAccountId] = useUrlState('accountId', '');
  // Sem filtro, só as contas ativas, como na Área de trabalho; a escolhida no filtro entra mesmo inativa.
  const balanceAccounts = (accounts.data ?? []).filter((account) =>
    accountId ? account.id === accountId : account.isActive,
  );
  const inactiveBalance =
    !accountId && (accounts.data ?? []).some((account) => !account.isActive && Number(account.balance) !== 0);
  const balance = balanceAccounts.reduce((sum, account) => sum + Number(account.balance), 0);
  const forecast = balanceAccounts.reduce((sum, account) => sum + Number(account.forecastBalance), 0);
  // A conta só aparece na lista quando há mais de uma e nenhuma foi escolhida no filtro.
  const showAccount = (accounts.data?.length ?? 0) > 1 && !accountId;
  const [categoryId, setCategoryId] = useUrlState('categoryId', '');
  const [costCenterId, setCostCenterId] = useUrlState('costCenterId', '');
  const [direction, setDirection] = useUrlState('direction', '', (value): value is string =>
    ['', 'IN', 'OUT'].includes(value),
  );
  const [status, setStatus] = useUrlState('status', '', (value): value is string =>
    ['', 'pending', 'overdue', 'settled'].includes(value),
  );
  const [settling, setSettling] = useState<Entry | null>(null);
  const [deleting, setDeleting] = useState<Entry | null>(null);
  const [charge, setCharge] = useState<ChargeResult | null>(null);
  const dq = useDebounced(q);
  const { from, to } = monthBounds(month);
  const filters = {
    from,
    to,
    q: dq || undefined,
    accountId: accountId || undefined,
    categoryId: categoryId || undefined,
    costCenterId: costCenterId || undefined,
    direction: direction || undefined,
    status: status || undefined,
  };

  const any = useQuery({
    queryKey: ['financial', 'entries', 'any'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<EntriesPage>('/financial/entries', { limit: 1 }, { signal }),
  });
  const {
    query: list,
    rows,
    data: first,
    pagination,
  } = usePagedQuery({
    queryKey: ['financial', 'entries', filters],
    queryFn: (page, signal) =>
      api.get<EntriesPage>('/financial/entries', { ...filters, ...page }, { signal }),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['financial'] });
  // Os filtros da página num só botão (`FilterButton`), aplicados juntos e mostrados como etiquetas removíveis.
  const filterGroups: FilterGroup[] = [
    {
      key: 'accountId',
      title: 'Conta',
      allLabel: 'Todas as contas',
      options: (accounts.data ?? []).map((a) => ({ value: a.id, label: a.name })),
    },
    {
      key: 'categoryId',
      title: 'Categoria',
      allLabel: 'Todas as categorias',
      options: (categories.data?.items ?? []).flatMap((c) => [
        { value: c.id, label: c.name },
        ...(c.children ?? []).map((k) => ({ value: k.id, label: `${c.name} › ${k.name}` })),
      ]),
    },
    {
      key: 'costCenterId',
      title: 'Centro de custo',
      allLabel: 'Todos os centros de custo',
      options: (centers.data ?? []).map((c) => ({ value: c.id, label: c.name })),
    },
    {
      key: 'direction',
      title: 'Tipo',
      allLabel: 'Entradas e saídas',
      options: [
        { value: 'IN', label: 'Entradas' },
        { value: 'OUT', label: 'Saídas' },
      ],
    },
    {
      key: 'status',
      title: 'Situação',
      allLabel: 'Todas as situações',
      options: [
        { value: 'pending', label: 'A receber / a pagar' },
        { value: 'overdue', label: 'Vencidas' },
        { value: 'settled', label: 'Recebidas / pagas' },
      ],
    },
  ];
  const filterValues = { accountId, categoryId, costCenterId, direction, status };
  const applyFilters = (next: Record<string, string | undefined>) => {
    setAccountId(next.accountId ?? '');
    setCategoryId(next.categoryId ?? '');
    setCostCenterId(next.costCenterId ?? '');
    setDirection(next.direction ?? '');
    setStatus(next.status ?? '');
  };

  const settle = useMutation({
    mutationFn: (v: { id: string; date: string; accountId: string | null }) =>
      api.post(`/financial/entries/${v.id}/settle`, { date: v.date, accountId: v.accountId }),
    onMutate: () => toast.loading('Registrando baixa…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Baixa registrada.', { id });
      setSettling(null);
      refresh();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const unsettle = useMutation({
    mutationFn: (id: string) => api.post(`/financial/entries/${id}/unsettle`),
    onMutate: () => toast.loading('Desfazendo baixa…'),
    onSuccess: (_r, _v, id) => (toast.success('Baixa desfeita.', { id }), refresh()),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const remove = useMutation({
    mutationFn: (v: { id: string; scope: 'this' | 'following' }) =>
      api.del(`/financial/entries/${v.id}?scope=${v.scope}`),
    onMutate: () => toast.loading('Excluindo lançamento…'),
    onSuccess: (_r, _v, id) => {
      toast.success('O lançamento foi excluído.', { id });
      setDeleting(null);
      refresh();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });

  const askDelete = async (e: Entry) => {
    if (e.billId)
      return toast.error('Este lançamento foi gerado por uma fatura. Cancele a fatura em Faturas.');
    if (e.recurrenceGroupId && e.recurringMonthly) return setDeleting(e);
    const ok = await confirm({
      title: e.isTransfer ? 'Deseja excluir esta transferência?' : 'Deseja excluir este lançamento?',
      message: e.isTransfer
        ? 'Os dois lançamentos da transferência (saída e entrada) serão excluídos.'
        : e.description,
      danger: true,
      confirmLabel: 'Excluir',
    });
    if (ok) remove.mutate({ id: e.id, scope: 'this' });
  };

  if (any.data && any.data.total === 0 && !list.isLoading && !list.isError && rows.length === 0)
    return (
      <EmptyState
        illustration="finance"
        title="Organize o financeiro do escritório"
        description="Registre entradas, saídas e transferências e acompanhe o fluxo de caixa."
        action={<AddEntryMenu />}
        learnMore={<a href="/app/support">Saiba mais sobre o módulo financeiro</a>}
      />
    );

  return (
    <div className="stack-sm">
      <div className="page-toolbar">
        <MonthNav value={month} onChange={setMonth} />
        <FilterButton
          title="Filtros dos lançamentos"
          groups={filterGroups}
          value={filterValues}
          onApply={applyFilters}
        />
        <SearchBox inputLabel="Buscar lançamentos" value={q} onChange={(value) => setQ(value)} />
      </div>
      <FilterChips
        groups={filterGroups}
        value={filterValues}
        onRemove={(key) => applyFilters({ ...filterValues, [key]: '' })}
      />
      {first && (
        <KpiRow label="Totais do período">
          {accounts.isError ? (
            <ErrorCard
              title="Não foi possível carregar o saldo."
              error={accounts.error}
              onRetry={() => void accounts.refetch()}
            />
          ) : (
            <Kpi
              label="Saldo"
              value={formatBRL(balance)}
              hint={`${formatBRL(forecast)} previsto${inactiveBalance ? ', só contas ativas' : ''}`}
              srLabel={`Saldo: ${balanceAccounts.length} ${balanceAccounts.length === 1 ? 'conta' : 'contas'}, ${formatBRL(balance)}`}
              tone={balance < 0 ? 'danger' : 'accent'}
              to={perms.feature('financial') ? '/app/financial/settings?section=accounts' : undefined}
              loading={accounts.isLoading}
            />
          )}
          {financialTotals(first.totals).map((t) => (
            <Kpi
              key={t.label}
              label={t.label}
              value={formatBRL(t.value)}
              hint={[`${t.count} ${t.count === 1 ? 'lançamento' : 'lançamentos'}`, t.period]
                .filter(Boolean)
                .join(' ')}
              srLabel={`${t.label}: ${t.count} ${t.count === 1 ? 'lançamento' : 'lançamentos'}, ${formatBRL(t.value)}`}
              share={t.total ? t.count / t.total : 0}
              tone={t.tone}
            />
          ))}
        </KpiRow>
      )}
      <Table
        selectionScope={filters}
        selectionTotal={first?.total}
        loadAll={(signal) =>
          collectCursorResults(
            (cursor) =>
              api.get<EntriesPage>('/financial/entries', { ...filters, cursor, limit: 100 }, { signal }),
            signal,
          )
        }
        onBulkComplete={refresh}
        bulkActions={
          perms.readOnly
            ? []
            : [
                {
                  label: 'Registrar baixas',
                  one: 'Registrar baixa',
                  when: (row) => row.status !== 'settled' && !row.billId && !row.isTransfer,
                  run: (row) => api.post(`/financial/entries/${row.id}/settle`),
                  prepare: async () => {
                    const value = await new Promise<{ date: string; accountId: string | null } | null>(
                      (finish) => setBulkSettle({ finish }),
                    );
                    return value ? (row) => api.post(`/financial/entries/${row.id}/settle`, value) : null;
                  },
                },
                {
                  label: 'Desfazer baixas',
                  one: 'Desfazer baixa',
                  confirmation:
                    'Os lançamentos voltam a ficar em aberto e as datas de recebimento e de pagamento serão apagadas. O saldo das contas será recalculado; esta ação não estorna pagamentos no provedor.',
                  when: (row) => row.status === 'settled' && !row.billId && !row.isTransfer,
                  run: (row) => api.post(`/financial/entries/${row.id}/unsettle`),
                },
                {
                  label: 'Excluir lançamentos',
                  one: 'Excluir lançamento',
                  danger: true,
                  operationKey: (row) => row.transferId ?? row.id,
                  when: (row) => !row.billId,
                  confirmation:
                    'Somente as ocorrências selecionadas serão excluídas. Em transferências, os dois lançamentos serão excluídos.',
                  run: (row) => api.del(`/financial/entries/${row.id}?scope=this`),
                },
              ]
        }
        actionsVisibility="always"
        caption="Lançamentos"
        rowKey={(e) => e.id}
        rows={rows}
        loading={list.isLoading || list.isPlaceholderData}
        error={list.isError ? <ErrorCard error={list.error} onRetry={() => list.refetch()} /> : undefined}
        onRowClick={(e) =>
          setSearchParams((current) => {
            const next = new URLSearchParams(current);
            next.set('entry', e.id);
            return next;
          })
        }
        columns={[
          {
            key: 'due',
            header: 'Vencimento',
            width: COLUMN_WIDTH.date,
            render: (e) => (
              <>
                {date(e.dueDate)}
                {e.settled && e.settledAt && e.settledAt !== e.dueDate && (
                  <Sub>
                    {e.direction === 'IN' ? 'Recebida' : 'Paga'} em {date(e.settledAt)}
                  </Sub>
                )}
              </>
            ),
          },
          {
            key: 'desc',
            header: 'Descrição',
            render: (e) => {
              const meta = [
                e.bill ? `Fatura nº ${e.bill.number}` : null,
                e.documentNumber ? `Doc. ${e.documentNumber}` : null,
                e.costCenter?.name,
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <>
                  <span className="row" style={{ gap: 'var(--space-2)' }}>
                    {e.isTransfer && <Icon name="exchange" size="xs" aria-label="Transferência" />}
                    {e.recurrenceGroupId && e.recurringMonthly && (
                      <Icon name="repeat" size="xs" aria-label="Lançamento mensal" />
                    )}
                    <span className="list-title">{e.description}</span>
                  </span>
                  {meta && <Sub>{meta}</Sub>}
                </>
              );
            },
          },
          // Contato e categoria com largura própria: a descrição fica com o restante e quebra a linha quando precisa.
          { key: 'contact', header: 'Contato', width: '15%', render: (e) => e.counterpart?.name ?? '—' },
          {
            key: 'cat',
            header: showAccount ? 'Categoria / Conta' : 'Categoria',
            width: '15%',
            hideBelow: 'xl',
            render: (e) => (
              <>
                {/* Badge na cor da categoria, misturada à cor do texto para manter o contraste nos dois temas. */}
                {e.isTransfer ? (
                  <Badge tone="neutral">Transferência</Badge>
                ) : (
                  <Badge
                    wrap
                    data-category={e.category.id}
                    style={{ color: `color-mix(in oklab, ${e.category.color} 72%, var(--foreground))` }}
                  >
                    {e.category.name}
                  </Badge>
                )}
                {showAccount && <Sub>{e.account.name}</Sub>}
              </>
            ),
          },
          {
            key: 'value',
            header: 'Valor',
            width: COLUMN_WIDTH.money,
            align: 'right',
            render: (e) => (
              <>
                <span className={`${e.direction === 'IN' ? 'money-in' : 'money-out'} whitespace-nowrap`}>
                  {e.direction === 'OUT' ? '− ' : ''}
                  {formatBRL(e.value)}
                </span>
                {paidValue(e) && <Sub>Recebido {formatBRL(paidValue(e)!)}</Sub>}
              </>
            ),
          },
          {
            key: 'status',
            header: 'Situação',
            width: COLUMN_WIDTH.status,
            render: (e) => (
              <span className="row" style={{ gap: 'var(--space-2)' }}>
                <Badge tone={TONE[e.status]}>{ENTRY_STATUS_LABEL[e.status][e.direction]}</Badge>
                {e.chargeStatus && (
                  <Badge tone="info" className="max-lg:max-w-full max-lg:whitespace-normal">
                    Boleto: {chargeStatusLabel(e.chargeStatus)}
                  </Badge>
                )}
              </span>
            ),
          },
        ]}
        actions={(e) => (
          <>
            {chargeFromRecord(e) && (
              <IconButton
                label="Ver cobrança"
                variant="ghost"
                onClick={() => setCharge(chargeFromRecord(e))}
                size="icon-sm"
              >
                <Icon name="receipt" />
              </IconButton>
            )}
            {!e.isTransfer && !e.settled && (
              <IconButton
                label={e.direction === 'IN' ? 'Marcar como recebida' : 'Marcar como paga'}
                variant="ghost"
                className="completion-action"
                disabled={perms.readOnly}
                onClick={() => setSettling(e)}
                size="icon-sm"
              >
                <Icon name="check" />
              </IconButton>
            )}
            {!e.isTransfer && e.settled && (
              <IconButton
                label="Desfazer baixa"
                variant="ghost"
                disabled={perms.readOnly}
                onClick={async () => {
                  if (
                    await confirm({
                      title: 'Desfazer baixa deste lançamento?',
                      message:
                        'O lançamento voltará a ficar em aberto. O saldo da conta será recalculado; esta ação não estorna um pagamento no provedor.',
                      confirmLabel: 'Desfazer baixa',
                    })
                  )
                    unsettle.mutate(e.id);
                }}
                size="icon-sm"
              >
                <Icon name="undo-alt" />
              </IconButton>
            )}
            {!e.isTransfer && (
              <IconButton
                label="Editar"
                variant="ghost"
                disabled={perms.readOnly}
                onClick={() =>
                  quickAdd(e.direction === 'IN' ? 'FINANCIAL_IN' : 'FINANCIAL_OUT', { editId: e.id })
                }
                size="icon-sm"
              >
                <Icon name="edit" />
              </IconButton>
            )}
            <IconButton
              label="Excluir"
              variant="ghost"
              disabled={perms.readOnly}
              onClick={() => askDelete(e)}
              size="icon-sm"
            >
              <Icon name="trash-alt" />
            </IconButton>
          </>
        )}
        empty={<EmptyState compact filtered title="Nenhum lançamento encontrado" />}
      />
      <Pagination {...pagination} />
      {bulkSettle && (
        <SettleDialog
          title="Registrar baixas nos lançamentos selecionados"
          onClose={() => {
            bulkSettle.finish(null);
            setBulkSettle(null);
          }}
          onConfirm={(value) => {
            bulkSettle.finish(value);
            setBulkSettle(null);
          }}
        />
      )}
      {settling && (
        <SettleDialog
          title={settling.direction === 'IN' ? 'Marcar como recebida' : 'Marcar como paga'}
          defaultAccountId={settling.accountId}
          entryId={settling.id}
          loading={settle.isPending}
          onClose={() => setSettling(null)}
          onConfirm={(v) => settle.mutateAsync({ id: settling.id, ...v })}
        />
      )}
      {deleting && (
        <DeleteScopeDialog
          loading={remove.isPending}
          onClose={() => setDeleting(null)}
          onConfirm={(scope) => remove.mutate({ id: deleting.id, scope })}
        />
      )}
      {charge && <ChargeResultModal result={charge} onClose={() => setCharge(null)} />}
    </div>
  );
}
