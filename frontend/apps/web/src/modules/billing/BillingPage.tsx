import type { ReactNode } from 'react';
import { FilterButton, FilterChips, SearchBox, type FilterGroup } from '@orvya/ui';
import { collectCursorResults } from '@/lib/bulkSelection';
import { BulkTable as Table } from '@/components/BulkTable';
import { Link } from 'react-router-dom';
import { ErrorCard } from '@/components/ErrorCard';
import { useDebounced } from '@/lib/useDebounced';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { usePagedQuery } from '@/lib/usePagedQuery';
import {
  Icon,
  Badge,
  Button,
  Dropdown,
  EmptyState,
  IconButton,
  Kpi,
  KpiRow,
  PageHeader,
  Pagination,
  Segmented,
  Sub,
  TableCount,
  Tabs,
  useConfirm,
  useToast,
  type Column,
  COLUMN_WIDTH,
} from '@orvya/ui';
import { EXPENSE_STATUS_LABEL, formatBRL, HONORARY_STATUS_LABEL } from '@orvya/shared';
import { useQuickAdd, type QuickAddKind } from '@/app/quickAdd';
import { api, errorMessage } from '@/lib/api';
import { date, plural } from '@/lib/format';
import { useMembers } from '@/lib/lookups';
import { usePerms } from '@/lib/auth';
import {
  caseClient,
  percentText,
  STATUS_TONE,
  type BillingSummary,
  type Expense,
  type Honorary,
  type Page,
} from './shared';

import { AddActionButton } from '@/components/AddButton';
type Tab = 'honoraries' | 'expenses';
const TABS: { key: Tab; label: string; icon: ReactNode }[] = [
  { key: 'honoraries', label: 'Honorários', icon: <Icon name="money-bill" /> },
  { key: 'expenses', label: 'Despesas', icon: <Icon name="wallet" /> },
];
const ADD_LABEL: Record<Tab, string> = {
  honoraries: 'Adicionar honorário',
  expenses: 'Adicionar despesa',
};

/** Honorários no Financeiro: Honorários | Despesas. Exige `honoraries.access`. */
export default function BillingRoute({ embedded = false }: { embedded?: boolean }) {
  const perms = usePerms();
  if (!perms.can('honoraries.access'))
    return (
      <>
        {!embedded && <PageHeader title="Honorários" />}
        <EmptyState
          illustration="lock"
          title="Acesso restrito"
          description="Você não tem permissão para acessar honorários e despesas. Solicite ao administrador do escritório."
        />
      </>
    );
  return <BillingPage embedded={embedded} />;
}

function BillingPage({ embedded }: { embedded: boolean }) {
  const { billingTab: raw } = useParams();
  const tab: Tab = TABS.some((t) => t.key === raw) ? (raw as Tab) : 'honoraries';
  const quickAdd = useQuickAdd();
  const summary = useQuery({
    queryKey: ['billing', 'summary'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<BillingSummary>('/billing/summary', undefined, { signal }),
  });
  const s = summary.data;
  const totals: Totals = {
    data: s,
    loading: summary.isPending,
    error: summary.isError && !s ? summary.error : null,
    retry: () => void summary.refetch(),
  };
  const empty = s && s.honoraries.count + s.expenses.count + s.advances.count === 0;
  const add = (k: QuickAddKind) => quickAdd(k);

  const actions = (
    <Dropdown
      align="end"
      trigger={(p) => <AddActionButton text="Adicionar" label={ADD_LABEL[tab]} {...p} />}
      items={[
        { label: 'Honorário', onClick: () => add('HONORARY') },
        { label: 'Honorário com % no êxito', onClick: () => add('HONORARY_SUCCESS') },
        { label: 'Despesa', onClick: () => add('EXPENSE') },
      ]}
    />
  );

  return (
    <>
      {/* Dentro do Financeiro, o menu "Adicionar" fica no cabeçalho da página (FinancialPage). */}
      {!embedded && <PageHeader title="Honorários" actions={actions} />}
      {empty ? (
        <EmptyState
          illustration="finance"
          title="Aprimore sua gestão de honorários"
          description="Lance honorários e despesas, acompanhe o que falta faturar e gere faturas para os clientes."
          action={
            <Button icon={<Icon name="plus" />} onClick={() => add('HONORARY')}>
              Adicionar honorário
            </Button>
          }
          learnMore={<a href="/app/support">Saiba mais sobre honorários</a>}
        />
      ) : (
        <>
          <Tabs
            items={TABS}
            value={tab}
            renderLink={(item, props, content) => (
              <Link to={`/app/financial/honoraries/${item.key}`} {...props}>
                {content}
              </Link>
            )}
            ariaLabel="Honorários"
          />
          <div className="stack" style={{ marginTop: 'var(--space-6)' }}>
            {tab === 'honoraries' && <HonorariesTab totals={totals} />}
            {tab === 'expenses' && <ExpensesTab totals={totals} />}
          </div>
        </>
      )}
    </>
  );
}

interface Totals {
  data?: BillingSummary;
  loading: boolean;
  error: unknown;
  retry: () => void;
}

/** Totais da aba; sem a consulta, o aviso com a nova tentativa no lugar de valores zerados. */
function TotalsRow({
  label,
  totals,
  children,
}: {
  label: string;
  totals: Totals;
  children: (summary: BillingSummary | undefined) => ReactNode;
}) {
  if (totals.error)
    return (
      <ErrorCard title="Não foi possível carregar os totais." error={totals.error} onRetry={totals.retry} />
    );
  return <KpiRow label={label}>{children(totals.data)}</KpiRow>;
}

function useBillingList<T>(path: string, filters: Record<string, string | undefined>) {
  const qc = useQueryClient();
  const readOnly = usePerms().readOnly;
  const page = usePagedQuery({
    queryKey: ['billing', path, filters],
    queryFn: (page, signal) => api.get<Page<T>>(path, { ...filters, ...page }, { signal }),
  });
  return {
    ...page,
    readOnly,
    loadAll: (signal: AbortSignal) =>
      collectCursorResults(
        (cursor) => api.get<Page<T>>(path, { ...filters, cursor, limit: 100 }, { signal }),
        signal,
      ),
    refresh: () => {
      void qc.invalidateQueries({ queryKey: ['billing'] });
      void qc.invalidateQueries({ queryKey: ['financial'] });
    },
  };
}

function useRemove(path: string, loading: string, message: string) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (id: string) => api.del(`${path}/${id}`),
    onMutate: () => toast.loading(loading),
    onSuccess: (_r, _v, toastId) => {
      toast.success(message, { id: toastId });
      qc.invalidateQueries({ queryKey: ['billing'] });
      qc.invalidateQueries({ queryKey: ['financial'] });
    },
    onError: (e, _v, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });
}

function Filters({
  q,
  setQ,
  status,
  setStatus,
  options,
  title,
}: {
  q: string;
  setQ: (v: string) => void;
  status: string;
  setStatus: (v: string) => void;
  options: Record<string, string>;
  title: string;
}) {
  const groups: FilterGroup[] = [
    {
      key: 'status',
      title: 'Status',
      allLabel: 'Todos os status',
      options: Object.entries(options).map(([value, label]) => ({ value, label })),
    },
  ];
  return (
    <div>
      <div className="page-toolbar">
        <FilterButton
          title={title}
          groups={groups}
          value={{ status }}
          onApply={(next) => setStatus(next.status ?? '')}
        />
        <SearchBox inputLabel="Buscar" value={q} onChange={(value) => setQ(value)} />
      </div>
      <FilterChips className="mt-2" groups={groups} value={{ status }} onRemove={() => setStatus('')} />
    </div>
  );
}

function HonorariesTab({ totals }: { totals: Totals }) {
  const quickAdd = useQuickAdd();
  const confirm = useConfirm();
  const members = useMembers();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const dq = useDebounced(q);
  const list = useBillingList<Honorary>('/honoraries', { q: dq || undefined, status: status || undefined });
  const { rows, total } = list;
  const remove = useRemove('/honoraries', 'Excluindo honorário…', 'O honorário foi excluído.');
  const columns: Column<Honorary>[] = [
    {
      key: 'status',
      header: 'Status',
      width: 112,
      render: (h) => (
        <Badge tone={STATUS_TONE[h.status] ?? 'neutral'}>{HONORARY_STATUS_LABEL[h.status] ?? h.status}</Badge>
      ),
    },
    { key: 'due', header: 'Vencimento', width: COLUMN_WIDTH.date, render: (h) => date(h.dueDate) || '—' },
    {
      key: 'desc',
      width: '18%',
      header: 'Descrição',
      render: (h) => (
        <>
          <span className="list-title">{h.description}</span>
          {h.kind === 'SUCCESS_PERCENTAGE' && <Sub>{percentText(h.successPct)}% no êxito</Sub>}
        </>
      ),
    },
    {
      key: 'case',
      header: 'Processo/cliente',
      render: (h) => {
        const c = caseClient(h);
        return (
          <>
            {c.main}
            <Sub>{c.sub}</Sub>
          </>
        );
      },
    },
    {
      key: 'resp',
      header: 'Responsável',
      width: 152,
      render: (h) => members.name(h.responsibleId),
    },
    {
      key: 'value',
      header: 'Valor',
      width: COLUMN_WIDTH.money,
      align: 'right',
      render: (h) => (h.value ? formatBRL(h.value) : '—'),
    },
    {
      key: 'received',
      header: 'Valor recebido',
      width: COLUMN_WIDTH.money,
      align: 'right',
      render: (h) => (h.receivedValue ? <span className="money-in">{formatBRL(h.receivedValue)}</span> : '—'),
    },
  ];
  return (
    <>
      <TotalsRow label="Totais dos honorários" totals={totals}>
        {(summary) => (
          <>
            <Kpi
              label="Total lançado (bruto)"
              value={formatBRL(summary?.honoraries.gross)}
              loading={totals.loading}
            />
            <Kpi
              label="Total faturado / recebido (líquido)"
              value={formatBRL(summary?.honoraries.billedReceivedNet)}
              tone="success"
              loading={totals.loading}
            />
            <Kpi
              label="Total a faturar (líquido)"
              value={formatBRL(summary?.honoraries.toBillNet)}
              loading={totals.loading}
            />
          </>
        )}
      </TotalsRow>
      <Filters
        title="Filtros dos honorários"
        q={q}
        setQ={setQ}
        status={status}
        setStatus={setStatus}
        options={HONORARY_STATUS_LABEL}
      />
      <TableCount>{plural(total, 'honorário', 'honorários')}</TableCount>
      <Table
        selectionScope={{ dq, status }}
        selectionTotal={total}
        loadAll={list.loadAll}
        onBulkComplete={list.refresh}
        bulkActions={
          list.readOnly
            ? []
            : [
                {
                  label: 'Excluir honorários',
                  one: 'Excluir honorário',
                  danger: true,
                  when: (row) => row.status === 'TO_BILL' || row.status === 'PENDING_SUCCESS',
                  run: (row) => api.del(`/honoraries/${row.id}`),
                },
              ]
        }
        caption="Honorários"
        rowKey={(h) => h.id}
        rows={rows}
        loading={list.query.isLoading || list.query.isPlaceholderData}
        error={
          list.query.isError ? (
            <ErrorCard error={list.query.error} onRetry={() => list.query.refetch()} />
          ) : undefined
        }
        columns={columns}
        onRowClick={(h) =>
          quickAdd(h.kind === 'SUCCESS_PERCENTAGE' ? 'HONORARY_SUCCESS' : 'HONORARY', { editId: h.id })
        }
        actions={(h) =>
          !list.readOnly && (h.status === 'TO_BILL' || h.status === 'PENDING_SUCCESS') ? (
            <>
              <IconButton
                label="Editar"
                variant="ghost"
                onClick={() =>
                  quickAdd(h.kind === 'SUCCESS_PERCENTAGE' ? 'HONORARY_SUCCESS' : 'HONORARY', {
                    editId: h.id,
                  })
                }
                size="icon-sm"
              >
                <Icon name="edit" />
              </IconButton>
              <IconButton
                label="Excluir"
                variant="ghost"
                onClick={async () =>
                  (await confirm({
                    title: 'Deseja excluir este honorário?',
                    message: h.description,
                    danger: true,
                    confirmLabel: 'Excluir',
                  })) && remove.mutate(h.id)
                }
                size="icon-sm"
              >
                <Icon name="trash-alt" />
              </IconButton>
            </>
          ) : null
        }
        empty={<EmptyState compact filtered title="Nenhum honorário encontrado" />}
      />
      <Pagination {...list.pagination} />
    </>
  );
}

function ExpensesTab({ totals }: { totals: Totals }) {
  const quickAdd = useQuickAdd();
  const confirm = useConfirm();
  const members = useMembers();
  const [kind, setKind] = useState<'CLIENT_EXPENSE' | 'ADVANCE'>('CLIENT_EXPENSE');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const dq = useDebounced(q);
  const list = useBillingList<Expense>('/expenses', {
    q: dq || undefined,
    status: status || undefined,
    kind,
  });
  const { rows, total } = list;
  const remove = useRemove(
    '/expenses',
    kind === 'ADVANCE' ? 'Excluindo adiantamento…' : 'Excluindo despesa…',
    kind === 'ADVANCE' ? 'O adiantamento foi excluído.' : 'A despesa foi excluída.',
  );
  return (
    <>
      <Segmented
        value={kind}
        onChange={(v) => (setKind(v), setStatus(''))}
        ariaLabel="Despesas ou adiantamentos"
        options={[
          { value: 'CLIENT_EXPENSE', label: 'Despesas' },
          { value: 'ADVANCE', label: 'Adiantamentos' },
        ]}
      />
      {kind === 'CLIENT_EXPENSE' ? (
        <TotalsRow label="Totais das despesas" totals={totals}>
          {(summary) => (
            <>
              <Kpi
                label="Total reembolsado"
                value={formatBRL(summary?.expenses.reimbursed)}
                tone="success"
                loading={totals.loading}
              />
              <Kpi
                label="Total a reembolsar"
                value={formatBRL(summary?.expenses.toReimburse)}
                loading={totals.loading}
              />
            </>
          )}
        </TotalsRow>
      ) : (
        <TotalsRow label="Totais dos adiantamentos" totals={totals}>
          {(summary) => (
            <>
              <Kpi
                label="Total adiantado"
                value={formatBRL(summary?.advances.advanced)}
                loading={totals.loading}
              />
              <Kpi
                label="Total utilizado"
                value={formatBRL(summary?.advances.used)}
                hint="Todas as despesas, inclusive as já reembolsadas"
                loading={totals.loading}
              />
              <Kpi
                label="Saldo"
                value={formatBRL(summary?.advances.balance)}
                tone={Number(summary?.advances.balance ?? 0) < 0 ? 'danger' : 'success'}
                loading={totals.loading}
              />
            </>
          )}
        </TotalsRow>
      )}
      <Filters
        title={kind === 'ADVANCE' ? 'Filtros dos adiantamentos' : 'Filtros das despesas'}
        q={q}
        setQ={setQ}
        status={status}
        setStatus={setStatus}
        options={
          kind === 'ADVANCE'
            ? { ADVANCED: 'Adiantado' }
            : { TO_REIMBURSE: 'A reembolsar', BILLED: 'Faturada', REIMBURSED: 'Reembolsada' }
        }
      />
      <TableCount>
        {kind === 'ADVANCE'
          ? plural(total, 'adiantamento', 'adiantamentos')
          : plural(total, 'despesa', 'despesas')}
      </TableCount>
      <Table
        selectionScope={{ dq, status, kind }}
        selectionTotal={total}
        loadAll={list.loadAll}
        onBulkComplete={list.refresh}
        bulkActions={
          list.readOnly
            ? []
            : [
                {
                  label: kind === 'ADVANCE' ? 'Excluir adiantamentos' : 'Excluir despesas',
                  one: kind === 'ADVANCE' ? 'Excluir adiantamento' : 'Excluir despesa',
                  danger: true,
                  when: (row) => row.status === 'TO_REIMBURSE' || row.status === 'ADVANCED',
                  run: (row) => api.del(`/expenses/${row.id}`),
                },
              ]
        }
        caption="Despesas"
        rowKey={(e) => e.id}
        rows={rows}
        loading={list.query.isLoading || list.query.isPlaceholderData}
        error={
          list.query.isError ? (
            <ErrorCard error={list.query.error} onRetry={() => list.query.refetch()} />
          ) : undefined
        }
        onRowClick={(e) => quickAdd('EXPENSE', { editId: e.id })}
        columns={[
          {
            key: 'status',
            header: 'Status',
            width: 112,
            render: (e) => (
              <Badge tone={STATUS_TONE[e.status] ?? 'neutral'}>
                {EXPENSE_STATUS_LABEL[e.status] ?? e.status}
              </Badge>
            ),
          },
          { key: 'date', header: 'Data', width: COLUMN_WIDTH.date, render: (e) => date(e.date) },
          {
            key: 'desc',
            width: '18%',
            header: 'Descrição',
            render: (e) => (
              <span className="row" style={{ gap: 'var(--space-2)' }}>
                <span className="list-title">{e.description}</span>
                {e.attachments.length > 0 && (
                  <Icon
                    name="paperclip"
                    size="xs"
                    aria-label={`${plural(e.attachments.length, 'anexo', 'anexos')}`}
                  />
                )}
              </span>
            ),
          },
          {
            key: 'case',
            header: 'Processo/cliente',
            render: (e) => {
              const c = caseClient(e);
              return (
                <>
                  {c.main}
                  <Sub>{c.sub}</Sub>
                </>
              );
            },
          },
          {
            key: 'resp',
            header: 'Responsável',
            width: 152,
            render: (e) => members.name(e.responsibleId),
          },
          {
            key: 'value',
            header: 'Valor',
            width: COLUMN_WIDTH.money,
            align: 'right',
            render: (e) => formatBRL(e.value),
          },
        ]}
        actions={(e) =>
          !list.readOnly && (e.status === 'TO_REIMBURSE' || e.status === 'ADVANCED') ? (
            <>
              <IconButton
                label="Editar"
                variant="ghost"
                onClick={() => quickAdd('EXPENSE', { editId: e.id })}
                size="icon-sm"
              >
                <Icon name="edit" />
              </IconButton>
              <IconButton
                label="Excluir"
                variant="ghost"
                onClick={async () =>
                  (await confirm({
                    title:
                      kind === 'ADVANCE'
                        ? 'Deseja excluir este adiantamento?'
                        : 'Deseja excluir esta despesa?',
                    message: e.description,
                    danger: true,
                    confirmLabel: 'Excluir',
                  })) && remove.mutate(e.id)
                }
                size="icon-sm"
              >
                <Icon name="trash-alt" />
              </IconButton>
            </>
          ) : null
        }
        empty={
          <EmptyState
            compact
            filtered
            title={kind === 'ADVANCE' ? 'Nenhum adiantamento encontrado' : 'Nenhuma despesa encontrada'}
          />
        }
      />
      <Pagination {...list.pagination} />
    </>
  );
}
