import {
  Dropdown,
  FilterButton,
  FilterChips,
  SearchBox,
  Toolbar,
  type FilterGroup,
  ModalActions,
} from '@orvya/ui';
import { BulkTable as Table } from '@/components/BulkTable';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { ErrorCard } from '@/components/ErrorCard';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Icon,
  Badge,
  BulkBar,
  Button,
  Card,
  DateInput,
  EmptyState,
  Field,
  Modal,
  Segmented,
  PageLoading,
  Spinner,
  Sub,
  TableCount,
  Textarea,
  useConfirm,
  useToast,
  COLUMN_WIDTH,
} from '@orvya/ui';
import { BILL_STATUS_LABEL, formatBRL } from '@orvya/shared';
import { ApiError, api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { useDebounced } from '@/lib/useDebounced';
import { addDaysIso, date, todayIso, plural } from '@/lib/format';
import { viewApiFile } from '@/components/document-viewer';
import { STATUS_TONE, type Expense, type Honorary } from '../billing/shared';
import type { Bill, BillDetail, BillTaxes, ChargeResult, ToBillRow } from './api';
import { ChargeInfo, ChargeResultModal, chargeFromRecord, chargeStatusLabel } from './ChargeResult';
import { MonthNav, SettleDialog } from './common';

/** Boleto/PIX que o cliente ainda consegue pagar; o cancelado, estornado ou já recebido não conta. */
const chargeOpen = (b: Bill) =>
  !!b.chargeExternalId &&
  ['PENDING', 'OVERDUE', 'AWAITING_RISK_ANALYSIS', 'DUNNING_REQUESTED'].includes(b.chargeStatus ?? 'PENDING');

/** Cancelada, removida ou estornada: não impede emitir outra, e os dados de pagamento dela não valem mais. */
const chargeDead = (b: Bill) => ['CANCELED', 'DELETED', 'REFUNDED'].includes(b.chargeStatus ?? '');

/** Pagamento confirmado pelo provedor (também o recuperado, o contestado e o que espera estorno): só o estorno reabre a fatura. */
const chargeReceived = (b: Bill) => !!b.chargeExternalId && !chargeOpen(b) && !chargeDead(b);

/** Motivo do erro para o aviso: o de um campo que não está na tela vale mais do que "Revise os campos indicados". */
const failure = (e: unknown, shown: string[] = []) =>
  (e instanceof ApiError && Object.entries(e.fieldErrors).find(([field]) => !shown.includes(field))?.[1]) ||
  errorMessage(e);

/** Situação das faturas emitidas, no botão único de filtros. */
const BILL_GROUPS: FilterGroup[] = [
  {
    key: 'status',
    title: 'Situação',
    allLabel: 'Todas as situações',
    options: Object.entries(BILL_STATUS_LABEL).map(([value, label]) => ({ value, label })),
  },
];

interface ToBillClient {
  client: { id: string; name: string; kind: string; simplesNacional: boolean };
  honoraries: (Honorary & { matter: { title: string } | null })[];
  expenses: (Expense & { matter: { title: string } | null })[];
  simplesNacional: boolean;
}
interface Preview {
  gross: string;
  net: string;
  honoraries: string;
  expenses: string;
  taxes: BillTaxes;
}

/** Faturas (Central de cobrança): A faturar | Faturas emitidas. */
export default function BillsTab() {
  const [sp, setSp] = useSearchParams();
  const view = sp.get('view') === 'issued' || sp.get('bill') ? 'issued' : 'to-bill';
  const clientId = sp.get('client');
  const billId = sp.get('bill');
  const set = (patch: Record<string, string | null>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) v ? n.set(k, v) : n.delete(k);
    setSp(n, { replace: true });
  };
  // A troca entre "A faturar" e "Faturas emitidas" fica no início da barra de ferramentas de cada lista.
  const switcher = (
    <Segmented
      value={view}
      onChange={(v) => set({ view: v === 'issued' ? 'issued' : null, client: null, bill: null })}
      ariaLabel="Central de cobrança"
      options={[
        { value: 'to-bill', label: 'A faturar' },
        { value: 'issued', label: 'Faturas emitidas' },
      ]}
    />
  );
  return (
    <div className="stack-sm">
      {clientId ? (
        <ToBillClientView
          clientId={clientId}
          onBack={() => set({ client: null })}
          onIssued={(id) => set({ client: null, view: 'issued', bill: id })}
        />
      ) : view === 'to-bill' ? (
        <ToBillList switcher={switcher} onOpen={(id) => set({ client: id })} />
      ) : (
        <IssuedBills
          switcher={switcher}
          openId={billId}
          onOpen={(id) => set({ bill: id })}
          // O link do aviso abre a fatura sem dizer a lista: ao fechar, fica em Faturas emitidas.
          onCloseDetail={() => set({ view: 'issued', bill: null })}
        />
      )}
    </div>
  );
}

function ToBillList({ switcher, onOpen }: { switcher: ReactNode; onOpen: (clientId: string) => void }) {
  const [q, setQ] = useState('');
  const list = useQuery({
    queryKey: ['financial', 'to-bill'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{ items: ToBillRow[]; totals: { expenses: string; honoraries: string; total: string } }>(
        '/financial/to-bill',
        undefined,
        { signal },
      ),
  });
  // Na Lixeira, os itens do cliente não se abrem nem se faturam até restaurar o contato.
  const deleted = (r: ToBillRow & { clientDeleted?: boolean }) => !!r.clientDeleted;
  const rows = (list.data?.items ?? []).filter(
    (r) => !q || r.clientName.toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <>
      <div className="page-toolbar">
        {switcher}
        <SearchBox inputLabel="Buscar faturamentos" value={q} onChange={(value) => setQ(value)} />
      </div>
      <Table
        caption="A faturar"
        rowKey={(r) => r.clientId}
        rows={rows}
        loading={list.isLoading || list.isPlaceholderData}
        error={list.isError ? <ErrorCard error={list.error} onRetry={() => list.refetch()} /> : undefined}
        onRowClick={(r) => !deleted(r) && onOpen(r.clientId)}
        columns={[
          {
            key: 'client',
            header: 'Cliente',
            render: (r) => (
              <>
                <span className="list-title">{r.clientName}</span>
                <Sub>{plural(r.itemsCount, 'item', 'itens')}</Sub>
                {deleted(r) && <Sub>Cliente na Lixeira. Restaure o contato para faturar.</Sub>}
              </>
            ),
          },
          {
            key: 'exp',
            header: 'Despesas',
            width: COLUMN_WIDTH.money,
            align: 'right',
            render: (r) => <span className="whitespace-nowrap">{formatBRL(r.expenses)}</span>,
          },
          {
            key: 'hon',
            header: 'Honorários',
            width: COLUMN_WIDTH.money,
            align: 'right',
            render: (r) => <span className="whitespace-nowrap">{formatBRL(r.honoraries)}</span>,
          },
          {
            key: 'total',
            header: 'Total',
            width: COLUMN_WIDTH.money,
            align: 'right',
            render: (r) => <strong className="whitespace-nowrap">{formatBRL(r.total)}</strong>,
          },
        ]}
        actionsVisibility="always"
        actions={(r) =>
          !deleted(r) && (
            <Button variant="link" size="sm" onClick={() => onOpen(r.clientId)}>
              Faturar
            </Button>
          )
        }
        empty={
          <EmptyState
            compact
            illustration="invoice"
            title="Nenhum item a faturar"
            description="Honorários e despesas ficam aqui até entrarem numa fatura."
          />
        }
      />
    </>
  );
}

function ToBillClientView({
  clientId,
  onBack,
  onIssued,
}: {
  clientId: string;
  onBack: () => void;
  onIssued: (billId: string) => void;
}) {
  const perms = usePerms();
  const data = useQuery({
    queryKey: ['financial', 'to-bill', clientId],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<ToBillClient>(`/financial/to-bill/${clientId}`, undefined, { signal }),
  });
  const [hon, setHon] = useState<string[]>([]);
  const [exp, setExp] = useState<string[]>([]);
  /** Itens da fatura a gerar: os marcados nas duas listas ou só o do botão direito. */
  const [generating, setGenerating] = useState<{ hon: string[]; exp: string[] } | null>(null);
  const seen = useRef(new Set<string>());
  useEffect(() => {
    const d = data.data;
    if (!d) return;
    const today = todayIso();
    // A lista recarrega sozinha (cadastro pelo "+", volta da rede): só o item novo recebe a marcação padrão.
    const known = seen.current;
    seen.current = new Set([...d.honoraries, ...d.expenses].map((row) => row.id));
    const marked = (row: { id: string }, current: string[], standard: boolean) =>
      known.has(row.id) ? current.includes(row.id) : standard;
    setHon((current) =>
      d.honoraries
        .filter((h) => marked(h, current, !h.dueDate || h.dueDate.slice(0, 10) <= today))
        .map((h) => h.id),
    );
    setExp((current) => d.expenses.filter((e) => marked(e, current, true)).map((e) => e.id));
  }, [data.data]);
  const d = data.data;
  const sum = useMemo(() => {
    if (!d) return 0;
    return (
      d.honoraries.filter((h) => hon.includes(h.id)).reduce((a, h) => a + Number(h.value ?? 0), 0) +
      d.expenses.filter((e) => exp.includes(e.id)).reduce((a, e) => a + Number(e.value), 0)
    );
  }, [d, hon, exp]);
  const back = (
    <div className="row">
      <Button variant="link" size="sm" icon={<Icon name="arrow-left" />} onClick={onBack}>
        A faturar
      </Button>
    </div>
  );
  if (!d)
    return data.isError ? (
      <div className="stack-sm">
        {back}
        <ErrorCard error={data.error} onRetry={() => data.refetch()} />
      </div>
    ) : (
      <PageLoading />
    );
  const count = hon.length + exp.length;
  return (
    <div className="stack-sm">
      {back}
      <h2 style={{ margin: 0 }}>{d.client.name}</h2>
      {d.honoraries.length > 0 && (
        <Card title="Honorários">
          {/* "Gerar fatura" fica só no rodapé fixo, com o total da seleção das duas listas. */}
          <BulkBar
            count={hon.length}
            onClear={() => setHon([])}
            total={d.honoraries.length}
            onSelectAll={() => setHon(d.honoraries.map((row) => row.id))}
            disabled={perms.readOnly}
          />
          <Table
            caption="Honorários a faturar"
            selectable
            selected={hon}
            onSelectedChange={setHon}
            contextMenu={
              perms.readOnly
                ? undefined
                : (h) => [
                    {
                      label: 'Gerar fatura só com este item',
                      icon: <Icon name="file-alt" />,
                      onClick: () => setGenerating({ hon: [h.id], exp: [] }),
                    },
                  ]
            }
            rowKey={(h) => h.id}
            rows={d.honoraries}
            columns={[
              { key: 'due', header: 'Vencimento', width: COLUMN_WIDTH.date, render: (h) => date(h.dueDate) },
              {
                key: 'desc',
                header: 'Descrição',
                render: (h) => (
                  <>
                    <span className="list-title">{h.description}</span>
                    <Sub>{h.matter?.title ?? ''}</Sub>
                  </>
                ),
              },
              {
                key: 'value',
                header: 'Valor',
                width: COLUMN_WIDTH.money,
                align: 'right',
                render: (h) => <span className="whitespace-nowrap">{formatBRL(h.value)}</span>,
              },
            ]}
          />
        </Card>
      )}
      {d.expenses.length > 0 && (
        <Card title="Despesas (reembolso)">
          <BulkBar
            count={exp.length}
            onClear={() => setExp([])}
            total={d.expenses.length}
            onSelectAll={() => setExp(d.expenses.map((row) => row.id))}
            disabled={perms.readOnly}
          />
          <Table
            caption="Despesas a faturar"
            selectable
            selected={exp}
            onSelectedChange={setExp}
            contextMenu={
              perms.readOnly
                ? undefined
                : (e) => [
                    {
                      label: 'Gerar fatura só com este item',
                      icon: <Icon name="file-alt" />,
                      onClick: () => setGenerating({ hon: [], exp: [e.id] }),
                    },
                  ]
            }
            rowKey={(e) => e.id}
            rows={d.expenses}
            columns={[
              { key: 'date', header: 'Data', width: COLUMN_WIDTH.date, render: (e) => date(e.date) },
              {
                key: 'desc',
                header: 'Descrição',
                render: (e) => (
                  <>
                    <span className="list-title">{e.description}</span>
                    <Sub>{e.matter?.title ?? ''}</Sub>
                  </>
                ),
              },
              {
                key: 'value',
                header: 'Valor',
                width: COLUMN_WIDTH.money,
                align: 'right',
                render: (e) => <span className="whitespace-nowrap">{formatBRL(e.value)}</span>,
              },
            ]}
          />
        </Card>
      )}
      {!d.honoraries.length && !d.expenses.length && (
        <EmptyState compact illustration="invoice" title="Nenhum item a faturar para este cliente" />
      )}
      <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background px-4 py-3">
        <span>
          {plural(count, 'item', 'itens')} · <strong>{formatBRL(sum)}</strong> bruto
        </span>
        <Button
          icon={<Icon name="file-alt" />}
          disabled={!count || perms.readOnly}
          onClick={() => setGenerating({ hon, exp })}
        >
          Gerar fatura
        </Button>
      </div>
      {generating && (
        <GenerateBillModal
          clientId={clientId}
          clientName={d.client.name}
          honoraryIds={generating.hon}
          expenseIds={generating.exp}
          onClose={() => setGenerating(null)}
          onIssued={onIssued}
        />
      )}
    </div>
  );
}

function GenerateBillModal({
  clientId,
  clientName,
  honoraryIds,
  expenseIds,
  onClose,
  onIssued,
}: {
  clientId: string;
  clientName: string;
  honoraryIds: string[];
  expenseIds: string[];
  onClose: () => void;
  onIssued: (id: string) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [dueDate, setDueDate] = useState<string | null>(() => addDaysIso(todayIso(), 10));
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const sel = { clientId, honoraryIds, expenseIds };
  const preview = useQuery({
    queryKey: ['financial', 'bill-preview', sel],
    queryFn: () => api.post<Preview>('/financial/bills/preview', sel),
  });
  const create = useMutation({
    mutationFn: () => api.post<BillDetail>('/financial/bills', { ...sel, dueDate, notes: notes || null }),
    onMutate: () => toast.loading('Gerando fatura…'),
    onSuccess: (b, _v, id) => {
      editor.commit();
      toast.success(`Fatura nº ${b.number} gerada.`, { id });
      qc.invalidateQueries({ queryKey: ['financial'] });
      qc.invalidateQueries({ queryKey: ['billing'] });
      onIssued(b.id);
    },
    onError: (e, _v, id) => {
      setErrors(e instanceof ApiError ? e.fieldErrors : {});
      toast.error(failure(e, ['dueDate', 'notes']), { id });
    },
  });
  const editor = useEditorGuard({ dueDate, notes, honoraryIds, expenseIds }, create.isPending);
  const requestClose = () => editor.close(onClose);
  const p = preview.data;
  return (
    <Modal
      open
      onClose={requestClose}
      title="Gerar fatura"
      size="medium"
      description={`Cliente: ${clientName}`}
      footer={
        <ModalActions
          onCancel={requestClose}
          confirmLabel="Gerar fatura"
          onConfirm={() => create.mutate()}
          loading={create.isPending}
          disabled={
            !dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || !p || preview.isError || preview.isFetching
          }
        />
      }
    >
      <div className="stack-sm">
        <Field label="Vencimento" required error={dueDate ? errors.dueDate : 'Obrigatório'}>
          <DateInput value={dueDate} onChange={setDueDate} aria-label="Vencimento" />
        </Field>
        <Field
          label="Observações"
          htmlFor="bill-notes"
          hint="Aparecem na fatura impressa"
          error={errors.notes}
        >
          <Textarea
            id="bill-notes"
            rows={2}
            maxLength={2000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </Field>
        {preview.isError ? (
          <ErrorCard error={preview.error} onRetry={() => preview.refetch()} />
        ) : !p ? (
          <Spinner />
        ) : (
          // O corpo do modal quebra palavras em qualquer ponto: o valor não encolhe, para não partir "R$ 10.890,50".
          <div
            className="ml-auto flex max-w-[420px] flex-col gap-1 *:flex *:justify-between *:gap-3 *:tabular-nums [&>div>:first-child]:min-w-0 [&>div>:last-child]:shrink-0 [&>div>:last-child]:whitespace-nowrap"
            aria-label="Resumo da fatura"
          >
            <div>
              <span>Honorários</span>
              <span>{formatBRL(p.honoraries)}</span>
            </div>
            <div>
              <span>Despesas (sem retenção)</span>
              <span>{formatBRL(p.expenses)}</span>
            </div>
            <div>
              <strong>Valor bruto</strong>
              <strong>{formatBRL(p.gross)}</strong>
            </div>
            {p.taxes.items.map((t) => (
              <div key={t.name} className={t.applied ? undefined : 'muted'}>
                <span>
                  Retenção {t.name} ({String(t.pct).replace('.', ',')}%){t.applied ? '' : ' — não aplicada'}
                </span>
                <span>{t.applied ? `− ${formatBRL(t.value)}` : formatBRL(0)}</span>
              </div>
            ))}
            {p.taxes.simplesNacional && (
              <div className="muted">
                <span>Isento de retenções (Simples Nacional)</span>
                <span />
              </div>
            )}
            <div className="border-t border-border pt-1 text-base font-semibold">
              <span>Valor líquido</span>
              <span>{formatBRL(p.net)}</span>
            </div>
          </div>
        )}
        <p className="muted" style={{ margin: 0 }}>
          Gera um lançamento "A receber" na conta padrão.
        </p>
      </div>
    </Modal>
  );
}

function IssuedBills({
  switcher,
  openId,
  onOpen,
  onCloseDetail,
}: {
  switcher: ReactNode;
  openId: string | null;
  onOpen: (id: string) => void;
  onCloseDetail: () => void;
}) {
  const qc = useQueryClient();
  const perms = usePerms();
  const [bulkSettle, setBulkSettle] = useState<{
    finish: (value: { date: string; accountId: string | null } | null) => void;
  } | null>(null);
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  // A busca procura em todos os meses: quem tem o número ou o nome nem sempre sabe o mês da emissão.
  const term = useDebounced(q).trim();
  const list = useQuery({
    queryKey: ['financial', 'bills', term ? { q: term } : month, status],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{ items: Bill[]; count: number; totals: { gross: string; net: string; paid: string } }>(
        '/financial/bills',
        { ...(term ? { q: term } : { month }), status: status || undefined },
        { signal },
      ),
  });
  const rows = list.data?.items ?? [];
  return (
    <>
      <Toolbar>
        {switcher}
        <MonthNav
          value={month}
          onChange={(value) => {
            setMonth(value);
            setQ('');
          }}
        />
        <FilterButton
          title="Filtros das faturas"
          groups={BILL_GROUPS}
          value={{ status }}
          onApply={(next) => setStatus(next.status ?? '')}
        />
        <SearchBox inputLabel="Buscar faturas" value={q} onChange={(value) => setQ(value)} />
      </Toolbar>
      <FilterChips
        className="-mt-2 mb-4"
        groups={BILL_GROUPS}
        value={{ status }}
        onRemove={() => setStatus('')}
      />
      {list.data && list.data.count > 0 && (
        <TableCount>
          {plural(list.data.count, 'fatura', 'faturas')} · {formatBRL(list.data.totals.net)} líquido ·{' '}
          {formatBRL(list.data.totals.paid)} pago
          {term && ' · em todos os meses'}
        </TableCount>
      )}
      <Table
        selectionScope={{ month, status, term }}
        onBulkComplete={() => {
          void qc.invalidateQueries({ queryKey: ['financial'] });
          void qc.invalidateQueries({ queryKey: ['billing'] });
        }}
        bulkActions={[
          {
            label: 'Baixar faturas agrupadas',
            one: 'Baixar fatura agrupada',
            run: (row) => api.download(`/financial/bills/${row.id}/pdf`, { layout: 'grouped' }),
          },
          {
            label: 'Baixar faturas separadas',
            one: 'Baixar fatura separada',
            run: (row) => api.download(`/financial/bills/${row.id}/pdf`, { layout: 'separated' }),
          },
          ...(!perms.readOnly
            ? [
                {
                  label: 'Marcar como pagas',
                  one: 'Marcar como paga',
                  when: (row: Bill) => ['OPEN', 'OVERDUE'].includes(row.status) && !chargeOpen(row),
                  run: (row: Bill) => api.post(`/financial/bills/${row.id}/mark-paid`),
                  prepare: async () => {
                    const value = await new Promise<{ date: string; accountId: string | null } | null>(
                      (finish) => setBulkSettle({ finish }),
                    );
                    return value
                      ? (row: Bill) => api.post(`/financial/bills/${row.id}/mark-paid`, value)
                      : null;
                  },
                },
                {
                  label: 'Desfazer pagamentos',
                  one: 'Desfazer pagamento',
                  when: (row: Bill) => row.status === 'PAID' && !chargeReceived(row),
                  confirmation: 'As faturas voltarão a ficar em aberto.',
                  run: (row: Bill) => api.post(`/financial/bills/${row.id}/reopen`),
                },
                {
                  label: 'Cancelar faturas',
                  one: 'Cancelar fatura',
                  danger: true,
                  when: (row: Bill) => ['OPEN', 'OVERDUE'].includes(row.status),
                  confirmation:
                    'Os itens voltarão para A faturar e os lançamentos a receber serão excluídos. Os números das faturas não serão reutilizados.',
                  run: (row: Bill) => api.post(`/financial/bills/${row.id}/cancel`),
                },
              ]
            : []),
        ]}
        caption="Faturas emitidas"
        rowKey={(b) => b.id}
        rows={rows}
        loading={list.isLoading || list.isPlaceholderData}
        error={list.isError ? <ErrorCard error={list.error} onRetry={() => list.refetch()} /> : undefined}
        onRowClick={(b) => onOpen(b.id)}
        columns={[
          {
            key: 'number',
            header: 'Número',
            width: COLUMN_WIDTH.number,
            render: (b) => <span className="list-title">{b.number}</span>,
          },
          { key: 'issue', header: 'Emissão', width: COLUMN_WIDTH.date, render: (b) => date(b.issueDate) },
          { key: 'due', header: 'Vencimento', width: COLUMN_WIDTH.date, render: (b) => date(b.dueDate) },
          {
            key: 'paid',
            header: 'Pagamento',
            width: COLUMN_WIDTH.date,
            render: (b) => (b.paidAt ? date(b.paidAt) : '—'),
          },
          { key: 'client', header: 'Cliente', render: (b) => b.client.name },
          {
            key: 'value',
            header: 'Valor',
            width: COLUMN_WIDTH.money,
            align: 'right',
            render: (b) => (
              <>
                <span className="whitespace-nowrap">{formatBRL(b.netValue)}</span>
                {b.netValue !== b.grossValue && <Sub>bruto {formatBRL(b.grossValue)}</Sub>}
              </>
            ),
          },
          {
            key: 'status',
            header: 'Situação',
            width: COLUMN_WIDTH.status,
            render: (b) => (
              <span className="row" style={{ gap: 'var(--space-2)' }}>
                <Badge tone={STATUS_TONE[b.status] ?? 'neutral'}>{BILL_STATUS_LABEL[b.status]}</Badge>
                {b.chargeStatus && (
                  <Badge tone="info" className="max-lg:max-w-full max-lg:whitespace-normal">
                    Cobrança: {chargeStatusLabel(b.chargeStatus)}
                  </Badge>
                )}
              </span>
            ),
          },
        ]}
        empty={
          term ? (
            <EmptyState
              compact
              filtered
              title="Nenhuma fatura encontrada"
              description="Confira o nome do cliente ou o número da fatura. A busca vale para todos os meses."
            />
          ) : status ? (
            <EmptyState compact filtered title="Nenhuma fatura com esta situação neste mês" />
          ) : (
            <EmptyState
              compact
              illustration="invoice"
              title="Nenhuma fatura emitida neste mês"
              description="Gere faturas a partir da aba A faturar."
            />
          )
        }
      />
      {bulkSettle && (
        <SettleDialog
          title="Marcar faturas selecionadas como pagas"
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
      {openId && <BillDetailModal id={openId} onClose={onCloseDetail} />}
    </>
  );
}

function BillDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const perms = usePerms();
  const [paying, setPaying] = useState(false);
  const [charge, setCharge] = useState<ChargeResult | null>(null);
  const bill = useQuery({
    queryKey: ['financial', 'bill', id],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<BillDetail>(`/financial/bills/${id}`, undefined, { signal }),
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['financial'] });
    qc.invalidateQueries({ queryKey: ['billing'] });
  };
  const action = useMutation({
    mutationFn: (v: { path: string; body?: unknown }) =>
      api.post<BillDetail>(`/financial/bills/${id}/${v.path}`, v.body ?? {}),
    onMutate: (v) =>
      toast.loading(
        v.path === 'mark-paid'
          ? 'Marcando fatura como paga…'
          : v.path === 'cancel'
            ? 'Cancelando fatura…'
            : 'Desfazendo pagamento…',
      ),
    onSuccess: (_r, v, toastId) => {
      toast.success(
        v.path === 'mark-paid'
          ? 'Fatura marcada como paga.'
          : v.path === 'cancel'
            ? 'Fatura cancelada. Os itens voltaram para "A faturar".'
            : 'Pagamento desfeito.',
        { id: toastId },
      );
      setPaying(false);
      refresh();
    },
    onError: (e, _v, toastId) => {
      toast.error(failure(e), { id: toastId });
      // A recusa por conflito vem de uma situação que mudou: a tela mostra a atual.
      if (e instanceof ApiError && e.status === 409) refresh();
    },
  });
  /** Com boleto/PIX em aberto, a baixa cancela a cobrança junto; mantê-la só depois de a pessoa saber que falhou. */
  const markPaid = async (value: { date: string; accountId: string | null }) => {
    if (!b || !chargeOpen(b)) return action.mutate({ path: 'mark-paid', body: value });
    const cancelToo = await confirm({
      title: `Cancelar o boleto/PIX da fatura nº ${b.number}?`,
      message:
        'Esta fatura tem uma cobrança em aberto. Ela será cancelada junto com a baixa, para o cliente não pagar duas vezes.',
      confirmLabel: 'Cancelar cobrança e marcar paga',
      cancelLabel: 'Voltar',
    });
    if (!cancelToo) return;
    // Enquanto a conta usa o provedor que emitiu a cobrança, manter o boleto/PIX prende o recebimento a ela.
    const issuer = b.entry?.account;
    const keepsAccount =
      !!issuer?.chargeEnabled &&
      (issuer.chargeProvider ?? 'ASAAS') === (b.chargeProvider ?? 'ASAAS') &&
      !!value.accountId &&
      value.accountId !== issuer.id;
    try {
      await action.mutateAsync({ path: 'mark-paid', body: { ...value, cancelCharge: true } });
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.code === 'BILL_CHARGE_CANCEL_FAILED' &&
        (await confirm({
          title: 'Marcar como paga mesmo assim?',
          message: `${error.message} Se continuar, o boleto/PIX segue valendo e o cliente ainda pode pagá-lo.${
            keepsAccount
              ? ` Com ele valendo, o recebimento ficará na conta "${issuer.name}", que o emitiu, e não na conta escolhida.`
              : ''
          }`,
          danger: true,
          confirmLabel: 'Marcar paga e manter a cobrança',
          cancelLabel: 'Voltar',
        }))
      )
        action.mutate({
          path: 'mark-paid',
          body: { ...value, accountId: keepsAccount ? null : value.accountId, cancelCharge: false },
        });
    }
  };
  const emit = useMutation({
    mutationFn: () => api.post<ChargeResult>(`/financial/bills/${id}/charge`, { billingType: 'UNDEFINED' }),
    onMutate: () => toast.loading('Emitindo cobrança…'),
    onSuccess: (c, _v, toastId) => {
      toast.success('Cobrança emitida.', { id: toastId });
      setCharge(c);
      refresh();
    },
    onError: (e, _v, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });
  // Cancelar ou dar baixa durante a emissão deixaria um boleto vivo de uma fatura encerrada.
  const busy = perms.readOnly || emit.isPending || action.isPending;
  // A fatura abre no visualizador em tela cheia, sem sair da tela, com Imprimir e Baixar no cabeçalho (17/12/2026; antes,
  // numa nova aba).
  const print = (layout: 'grouped' | 'separated') =>
    viewApiFile(`/financial/bills/${id}/pdf`, { name: 'fatura.pdf', query: { layout } });
  const b = bill.data;
  const open = b && (b.status === 'OPEN' || b.status === 'OVERDUE');
  const lastCharge = b ? chargeFromRecord(b) : null;
  const existingCharge = b && !chargeDead(b) ? lastCharge : null;
  return (
    <Modal
      open
      onClose={onClose}
      title={b ? `Fatura nº ${b.number}` : 'Fatura'}
      size="xwide"
      headerExtra={
        b && <Badge tone={STATUS_TONE[b.status] ?? 'neutral'}>{BILL_STATUS_LABEL[b.status]}</Badge>
      }
      footer={
        b && (
          <>
            {open && (
              <Button
                variant="outline"
                className="sm:mr-auto"
                icon={<Icon name="ban" />}
                disabled={busy}
                onClick={async () =>
                  (await confirm({
                    title: `Cancelar a fatura nº ${b.number}?`,
                    message:
                      'Os itens voltam para "A faturar" e o lançamento a receber é excluído. O número não será reutilizado.',
                    danger: true,
                    confirmLabel: 'Cancelar fatura',
                    cancelLabel: 'Voltar',
                  })) && action.mutate({ path: 'cancel' })
                }
              >
                Cancelar fatura
              </Button>
            )}
            <Dropdown
              align="end"
              trigger={(p) => (
                <Button variant="outline" iconRight={<Icon name="angle-down" />} {...p}>
                  Imprimir
                </Button>
              )}
              items={[
                { label: 'Agrupada', icon: <Icon name="print" />, onClick: () => print('grouped') },
                { label: 'Separada', icon: <Icon name="print" />, onClick: () => print('separated') },
              ]}
            />
            {b.status === 'PAID' && !chargeReceived(b) && (
              <Button
                variant="outline"
                icon={<Icon name="undo-alt" />}
                disabled={busy}
                onClick={async () => {
                  if (
                    await confirm({
                      title: `Desfazer pagamento da fatura nº ${b.number}?`,
                      message: 'A fatura voltará a ficar em aberto.',
                      confirmLabel: 'Desfazer pagamento',
                    })
                  )
                    action.mutate({ path: 'reopen' });
                }}
              >
                Desfazer pagamento
              </Button>
            )}
            {open && !existingCharge && (
              <Button
                variant="outline"
                icon={<Icon name="qrcode" />}
                loading={emit.isPending}
                disabled={perms.readOnly || action.isPending || b.entry?.account?.chargeEnabled === false}
                onClick={() => emit.mutate()}
              >
                Emitir boleto/PIX
              </Button>
            )}
            {open && (
              <Button icon={<Icon name="check" />} disabled={busy} onClick={() => setPaying(true)}>
                Marcar paga
              </Button>
            )}
          </>
        )
      }
    >
      {!b ? (
        bill.isError ? (
          <ErrorCard error={bill.error} onRetry={() => bill.refetch()} />
        ) : (
          <Spinner />
        )
      ) : (
        <div className="stack-sm">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
            <div>
              <Sub>Cliente</Sub>
              <div>{b.client.name}</div>
            </div>
            <div>
              <Sub>Emissão</Sub>
              <div>{date(b.issueDate)}</div>
            </div>
            <div>
              <Sub>Vencimento</Sub>
              <div>{date(b.dueDate)}</div>
            </div>
            <div>
              <Sub>Pagamento</Sub>
              <div>{b.paidAt ? date(b.paidAt) : '—'}</div>
            </div>
            <div>
              <Sub>Conta</Sub>
              <div>{b.entry?.account?.name ?? '—'}</div>
            </div>
          </div>
          <Table
            caption="Itens da fatura"
            rowKey={(r) => r.id}
            rows={[
              ...b.honoraries.map((h) => ({
                id: h.id,
                type: 'Honorário',
                date: h.dueDate,
                desc: h.description,
                matter: h.matter?.title,
                value: h.value,
              })),
              ...b.expenses.map((e) => ({
                id: e.id,
                type: 'Despesa',
                date: e.date,
                desc: e.description,
                matter: e.matter?.title,
                value: e.value,
              })),
            ]}
            columns={[
              { key: 'type', header: 'Tipo', width: COLUMN_WIDTH.short, render: (r) => r.type },
              { key: 'date', header: 'Data', width: COLUMN_WIDTH.date, render: (r) => date(r.date) },
              {
                key: 'desc',
                header: 'Descrição',
                render: (r) => (
                  <>
                    {r.desc}
                    <Sub>{r.matter ?? ''}</Sub>
                  </>
                ),
              },
              {
                key: 'value',
                header: 'Valor',
                width: COLUMN_WIDTH.money,
                align: 'right',
                render: (r) => <span className="whitespace-nowrap">{formatBRL(r.value)}</span>,
              },
            ]}
            empty={
              <EmptyState
                compact
                illustration="invoice"
                title="Os itens desta fatura foram devolvidos para A faturar"
              />
            }
          />
          <div className="ml-auto flex max-w-[420px] flex-col gap-1 *:flex *:justify-between *:gap-3 *:tabular-nums [&>div>:first-child]:min-w-0 [&>div>:last-child]:shrink-0 [&>div>:last-child]:whitespace-nowrap">
            <div>
              <strong>Valor bruto</strong>
              <strong>{formatBRL(b.grossValue)}</strong>
            </div>
            {(b.taxes?.items ?? [])
              .filter((t) => t.applied)
              .map((t) => (
                <div key={t.name}>
                  <span>
                    Retenção {t.name} ({String(t.pct).replace('.', ',')}%)
                  </span>
                  <span>− {formatBRL(t.value)}</span>
                </div>
              ))}
            {b.taxes?.simplesNacional && (
              <div className="muted">
                <span>Sem retenções (Simples Nacional)</span>
                <span />
              </div>
            )}
            <div className="border-t border-border pt-1 text-base font-semibold">
              <span>Valor líquido</span>
              <span>{formatBRL(b.netValue)}</span>
            </div>
          </div>
          {b.notes && (
            <p style={{ margin: 0 }}>
              <Sub>Observações</Sub>
              <br />
              {b.notes}
            </p>
          )}
          {lastCharge && (
            <Card title="Cobrança (boleto/PIX)">
              <ChargeInfo
                c={
                  existingCharge ?? {
                    status: lastCharge.status,
                    invoiceUrl: null,
                    bankSlipUrl: null,
                    identificationField: null,
                    pix: null,
                  }
                }
              />
            </Card>
          )}
          {b.status === 'PAID' && chargeReceived(b) && (
            <p className="muted" style={{ margin: 0 }}>
              Pagamento confirmado pelo provedor de cobrança. Para reabrir a fatura, faça o estorno no
              provedor.
            </p>
          )}
          {open && !existingCharge && b.entry?.account && !b.entry.account.chargeEnabled && (
            <p className="muted" style={{ margin: 0 }}>
              Credencie a conta "{b.entry.account.name}" em Financeiro › Configurações › Contas para emitir
              boleto/PIX.
            </p>
          )}
        </div>
      )}
      {paying && b && (
        <SettleDialog
          title={`Marcar a fatura nº ${b.number} como paga`}
          defaultAccountId={b.entry?.accountId}
          loading={action.isPending}
          confirmLabel="Marcar paga"
          onClose={() => setPaying(false)}
          onConfirm={markPaid}
        />
      )}
      {charge && <ChargeResultModal result={charge} onClose={() => setCharge(null)} />}
    </Modal>
  );
}
