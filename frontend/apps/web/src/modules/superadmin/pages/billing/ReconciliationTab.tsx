import { TabPanel, COLUMN_WIDTH } from '@orvya/ui';
import { useState } from 'react';
import { WebhooksPanel } from './WebhooksPanel';
import { invoicePath } from '../../paths';
import { Link } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Icon,
  Button,
  Field,
  FilterButton,
  FilterChips,
  FormModal,
  Pagination,
  Select,
  Table,
  Tabs,
  Textarea,
  Toolbar,
  useConfirm,
  useToast,
  type FilterGroup,
  type ToastResult,
} from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime, plural } from '@/lib/format';
import {
  adminListing,
  apiQuery,
  StatusBadge,
  TenantLink,
  useOperationToast,
  useQueryFilters,
  useSaPerms,
  type AdminPage,
  type OperationTracking,
} from '../../ui';
import { FilterSectionLayout } from '../../kit';

// Conferência com os provedores de pagamento (Asaas da plataforma; Asaas e Efí dos escritórios) — doc 06 §A.7 e §A.9.7.

interface Run {
  id: string;
  scope: 'PLATFORM' | 'TENANTS';
  status: string;
  startedAt: string;
  finishedAt: string | null;
  totals: { checked: number; divergences: number; autoFixed: number; open: number; skipped?: number } | null;
  error: string | null;
}
interface Item {
  id: string;
  runId: string;
  type: string;
  asaasPaymentId: string | null;
  localRef: string | null;
  tenant: { id: string; name: string } | null;
  localSnapshot: Record<string, unknown> | null;
  remoteSnapshot: Record<string, unknown> | null;
  status: string;
  note: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

const TYPE_LABEL: Record<string, string> = {
  MISSING_LOCAL: 'Ausente no Orvya',
  MISSING_REMOTE: 'Ausente no provedor',
  STATUS_MISMATCH: 'Status divergente',
  VALUE_MISMATCH: 'Valor divergente',
  DUE_DATE_MISMATCH: 'Vencimento divergente',
  SUBSCRIPTION_MISMATCH: 'Assinatura divergente',
  UNKNOWN_STATUS: 'Status desconhecido',
};
const DEFAULTS = { section: '', runId: '', status: 'OPEN', type: '' };
/** A situação das divergências fica no menu lateral, não nos filtros: "Limpar filtros" a mantém. */
const KEEP = ['status'];
/**
 * Situação das divergências, no menu lateral. "Abertas" é a padrão: sem `status` na URL, o valor padrão (`OPEN`) a deixa
 * marcada. "Todas" (o item do topo) fica como `ALL` na URL, e a API recebe a consulta sem situação.
 */
const ITEM_STATUS_GROUP: FilterGroup = {
  key: 'status',
  title: 'Situação',
  allLabel: 'Todas',
  options: [
    { value: 'OPEN', label: 'Abertas' },
    { value: 'AUTO_FIXED', label: 'Corrigidas automaticamente' },
    { value: 'APPLIED', label: 'Aplicadas' },
    { value: 'IGNORED', label: 'Ignoradas' },
  ],
};
/** Filtros das divergências (a situação fica no menu lateral). */
const ITEM_GROUPS: FilterGroup[] = [
  {
    key: 'type',
    title: 'Tipo',
    allLabel: 'Todos os tipos',
    options: Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label })),
  },
];

const snap = (s: Record<string, unknown> | null) =>
  s ? (
    <span>
      {['status', 'value', 'dueDate']
        .filter((k) => s[k] !== undefined && s[k] !== null)
        .map((k) => (
          <span key={k} className="block">
            {k === 'status' ? 'Status' : k === 'value' ? 'Valor' : 'Vencimento'}: {String(s[k]).slice(0, 10)}
          </span>
        ))}
    </span>
  ) : (
    '—'
  );

/** Conferência com o provedor: execuções, divergências e as notificações de pagamento (webhooks). */
export function ReconciliationTab() {
  const f = useQueryFilters(DEFAULTS, KEEP);
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const tab =
    f.values.section === 'webhooks'
      ? 'webhooks'
      : f.values.section === 'items' || f.values.runId
        ? 'items'
        : 'runs';
  const [scope, setScope] = useState<'PLATFORM' | 'TENANTS'>('PLATFORM');
  // A conferência roda em segundo plano: o aviso do envio segue a execução até o resultado.
  const [tracking, setTracking] = useState<OperationTracking | null>(null);
  const running = (r: Run) => r.status === 'RUNNING' || r.status === 'QUEUED';
  const finish = (r: Run): ToastResult => {
    if (r.status === 'DONE_WITH_ERRORS')
      return {
        tone: 'warning',
        message:
          'Conferência concluída, mas nem todas as contas responderam. Veja quais na lista de conferências.',
      };
    if (r.status === 'FAILED' || r.error)
      return {
        tone: 'error',
        message: 'A conferência não foi concluída. Veja o erro na lista de conferências.',
      };
    if (r.totals?.open)
      return {
        tone: 'warning',
        message: `Conferência concluída: ${r.totals.open} ${r.totals.open === 1 ? 'divergência aberta' : 'divergências abertas'} para análise.`,
      };
    const counts = r.totals
      ? [
          plural(r.totals.checked, 'verificada', 'verificadas'),
          plural(r.totals.autoFixed, 'corrigida', 'corrigidas'),
          ...(r.totals.skipped ? [plural(r.totals.skipped, 'avulsa fora', 'avulsas fora')] : []),
        ]
      : [];
    return {
      tone: 'success',
      message: `Conferência concluída${counts.length ? `: ${counts.join(', ')}` : ''}.`,
    };
  };
  const run = useMutation({
    mutationFn: () => api.post<Run>('/superadmin/billing/reconciliation/runs', { scope }),
    onMutate: () => toast.loading('Iniciando conferência…'),
    onSuccess: (r, _v, id) => {
      if (r?.id && running(r)) {
        toast.loading('Conferindo com os provedores…', { id });
        setTracking({ key: r.id, toastId: id });
      } else if (r?.id) toast.result(finish(r), { id });
      else toast.info('Conferência iniciada. Acompanhe o resultado na lista de conferências.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'recon'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const tracked = useQuery({
    queryKey: ['sa', 'recon', 'runs', 'tracking', tracking?.key],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<AdminPage<Run>>('/superadmin/billing/reconciliation/runs', { page: 1 }, { signal }),
    enabled: !!tracking,
    refetchInterval: 3000,
  });
  useOperationToast(
    tracking,
    tracked.data?.data.find((r) => r.id === tracking?.key),
    {
      describe: (r) => (running(r) ? { running: 'Conferindo com os provedores…' } : finish(r)),
      whenLeaving: 'Conferência em andamento. Acompanhe o resultado na lista de conferências.',
      onSettled: () => {
        setTracking(null);
        qc.invalidateQueries({ queryKey: ['sa', 'recon'] });
      },
    },
  );
  return (
    <>
      <p className="mt-0 mb-4 text-sm text-muted-foreground">
        Conferência diária com os provedores (03:00 e 03:30); o que não se corrige sozinho aparece aqui. As
        cobranças avulsas e os carnês dos escritórios ficam fora: não têm lançamento nem fatura para comparar.
      </p>
      {perms.canBilling && (
        <div className="mb-4 flex justify-end">
          <div className="row">
            <Select
              aria-label="O que conferir"
              value={scope}
              onChange={(e) => setScope(e.target.value as 'PLATFORM')}
              options={[
                { value: 'PLATFORM', label: 'Assinaturas do Orvya' },
                { value: 'TENANTS', label: 'Cobranças dos escritórios' },
              ]}
              className="w-56"
            />
            <Button icon={<Icon name="play" />} loading={run.isPending} onClick={() => run.mutate()}>
              Conferir agora
            </Button>
          </div>
        </div>
      )}

      <Tabs
        idPrefix="tabs-reconciliationpage-1"
        value={tab}
        // As divergências e as notificações guardam a situação no mesmo parâmetro (`status`), com valores próprios: ao entrar
        // nas notificações ou sair delas, a situação volta ao padrão (o menu lateral de uma lista não mostra o valor da outra).
        onChange={(k) =>
          f.set({
            section: k === 'runs' ? null : k,
            runId: null,
            ...((k === 'webhooks') !== (tab === 'webhooks') ? { status: null } : {}),
          })
        }
        items={[
          { key: 'runs', label: 'Conferências', icon: <Icon name="check-double" /> },
          {
            key: 'items',
            icon: <Icon name="exclamation-triangle" />,
            label: f.values.runId ? 'Divergências da conferência' : 'Todas as divergências',
          },
          { key: 'webhooks', label: 'Notificações de pagamento', icon: <Icon name="webhooks-logo" /> },
        ]}
      />
      <TabPanel idPrefix="tabs-reconciliationpage-1" value={tab}>
        <div className="mt-5">
          {tab === 'runs' ? <Runs f={f} /> : tab === 'items' ? <Items f={f} /> : <WebhooksPanel />}
        </div>
      </TabPanel>
    </>
  );
}

function Runs({ f }: { f: ReturnType<typeof useQueryFilters<typeof DEFAULTS>> }) {
  const query = apiQuery({ page: f.values.page, pageSize: f.values.pageSize });
  const q = useQuery({
    queryKey: ['sa', 'recon', 'runs', query],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<AdminPage<Run>>('/superadmin/billing/reconciliation/runs', query, { signal }),
    placeholderData: keepPreviousData,
    refetchInterval: (qq) =>
      qq.state.data?.data.some((r) => r.status === 'RUNNING' || r.status === 'QUEUED') ? 3000 : false,
  });
  const listing = adminListing(q, f, {
    title: 'Nenhuma conferência executada ainda',
    illustration: 'history',
  });
  return (
    <>
      <Table<Run>
        caption="Conferências executadas"
        {...listing.table}
        rowKey={(r) => r.id}
        onRowClick={(r) => f.set({ section: 'items', runId: r.id, status: 'ALL' })}
        rowLabel={(r) => `Ver divergências da conferência de ${dateTime(r.startedAt)}`}
        columns={[
          {
            key: 'start',
            header: 'Início',
            width: COLUMN_WIDTH.dateTime,
            render: (r) => dateTime(r.startedAt),
          },
          {
            key: 'end',
            header: 'Fim',
            width: COLUMN_WIDTH.dateTime,
            render: (r) => (r.finishedAt ? dateTime(r.finishedAt) : '—'),
          },
          {
            key: 'scope',
            header: 'Conferência',
            width: COLUMN_WIDTH.short,
            render: (r) => (r.scope === 'PLATFORM' ? 'Assinaturas do Orvya' : 'Cobranças dos escritórios'),
          },
          {
            key: 'status',
            header: 'Status',
            width: COLUMN_WIDTH.status,
            render: (r) => (
              <StatusBadge
                kind="generic"
                status={r.status}
                label={r.status === 'DONE_WITH_ERRORS' ? 'Concluída com falhas' : undefined}
              />
            ),
          },
          {
            key: 'checked',
            header: 'Verificados',
            width: COLUMN_WIDTH.number,
            align: 'right',
            render: (r) => r.totals?.checked ?? '—',
          },
          {
            key: 'div',
            header: 'Divergências',
            width: COLUMN_WIDTH.number,
            align: 'right',
            render: (r) => r.totals?.divergences ?? '—',
          },
          {
            key: 'fixed',
            header: 'Corrigidas',
            width: COLUMN_WIDTH.number,
            align: 'right',
            render: (r) => r.totals?.autoFixed ?? '—',
          },
          {
            key: 'open',
            header: 'Abertas',
            width: COLUMN_WIDTH.number,
            align: 'right',
            render: (r) => (
              <span className={r.totals?.open ? 'text-destructive' : undefined}>{r.totals?.open ?? '—'}</span>
            ),
          },
          { key: 'err', header: 'Erro', render: (r) => r.error ?? '' },
        ]}
      />
      {listing.pagination && <Pagination {...listing.pagination} />}
    </>
  );
}

function Items({ f }: { f: ReturnType<typeof useQueryFilters<typeof DEFAULTS>> }) {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const query = apiQuery({
    runId: f.values.runId,
    status: f.values.status === 'ALL' ? undefined : f.values.status,
    type: f.values.type,
    page: f.values.page,
    pageSize: f.values.pageSize,
  });
  const q = useQuery({
    queryKey: ['sa', 'recon', 'items', query],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<AdminPage<Item>>('/superadmin/billing/reconciliation/items', query, { signal }),
    placeholderData: keepPreviousData,
  });
  const [ignore, setIgnore] = useState<Item | null>(null);
  const [note, setNote] = useState('');
  const listing = adminListing(q, f, { title: 'Nenhuma divergência encontrada', illustration: 'alerts-ok' });
  // "Abertas" é a padrão e sai da URL; "Todas" (o item do topo, `null`) fica como `ALL`.
  const setStatus = (status: string | null) =>
    f.set({ status: status === null ? 'ALL' : status === 'OPEN' ? null : status });
  const resolve = useMutation({
    mutationFn: (p: { id: string; action: 'APPLY_REMOTE' | 'IGNORE'; note?: string }) =>
      api.post(`/superadmin/billing/reconciliation/items/${p.id}/resolve`, {
        action: p.action,
        note: p.note ?? null,
      }),
    onMutate: (p) =>
      toast.loading(p.action === 'IGNORE' ? 'Ignorando divergência…' : 'Aplicando dados do provedor…'),
    onSuccess: (_r, p, id) => {
      toast.success(p.action === 'IGNORE' ? 'Divergência ignorada.' : 'Dados do provedor aplicados.', { id });
      setIgnore(null);
      setNote('');
      qc.invalidateQueries({ queryKey: ['sa', 'recon'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <>
      <FilterSectionLayout group={ITEM_STATUS_GROUP} value={f.values.status} onChange={setStatus}>
        <Toolbar>
          <FilterButton
            title="Filtros das divergências"
            groups={ITEM_GROUPS}
            value={f.values}
            onApply={(next) => f.set({ type: next.type || null })}
          />
          {f.values.runId && (
            <Button variant="link" size="sm" onClick={() => f.set({ runId: null })}>
              Ver todas as divergências
            </Button>
          )}
        </Toolbar>
        <FilterChips
          className="-mt-2 mb-4"
          groups={ITEM_GROUPS}
          value={f.values}
          onRemove={(key) => f.set({ [key]: null })}
        />
        <Table<Item>
          caption="Divergências encontradas"
          {...listing.table}
          rowKey={(r) => r.id}
          actionsVisibility="always"
          columns={[
            {
              key: 'type',
              header: 'Tipo',
              width: COLUMN_WIDTH.short,
              render: (r) => TYPE_LABEL[r.type] ?? r.type,
            },
            {
              key: 'ref',
              header: 'Fatura / código no provedor',
              width: COLUMN_WIDTH.code,
              render: (r) => (
                <div>
                  {r.localRef && r.localRef.startsWith('c') ? (
                    <Link to={invoicePath(r.localRef)}>{r.localRef}</Link>
                  ) : (
                    (r.localRef ?? '—')
                  )}
                  <div>
                    <code>{r.asaasPaymentId ?? ''}</code>
                  </div>
                </div>
              ),
            },
            { key: 'tenant', header: 'Escritório', render: (r) => <TenantLink tenant={r.tenant} /> },
            { key: 'local', header: 'No Orvya', render: (r) => snap(r.localSnapshot) },
            { key: 'remote', header: 'Provedor', render: (r) => snap(r.remoteSnapshot) },
            {
              key: 'status',
              header: 'Resolução',
              render: (r) => (
                <div>
                  <StatusBadge kind="generic" status={r.status} />
                  {r.note && <div className="muted">{r.note}</div>}
                </div>
              ),
            },
            {
              key: 'at',
              header: 'Detectada em',
              width: COLUMN_WIDTH.dateTime,
              render: (r) => dateTime(r.createdAt),
            },
          ]}
          actions={(r) =>
            perms.canBilling && r.status === 'OPEN' ? (
              <div className="row flex-nowrap">
                {r.remoteSnapshot && (
                  <Button
                    size="sm"
                    variant="outline"
                    loading={resolve.isPending && resolve.variables?.id === r.id}
                    onClick={async () => {
                      if (
                        await confirm({
                          title: 'Aplicar os dados do provedor?',
                          message:
                            'A cobrança no Orvya passará a ter as informações registradas no provedor de pagamentos.',
                          confirmLabel: 'Aplicar',
                        })
                      )
                        resolve.mutate({ id: r.id, action: 'APPLY_REMOTE' });
                    }}
                  >
                    Aplicar dados do provedor
                  </Button>
                )}
                <Button size="sm" variant="link" onClick={() => setIgnore(r)}>
                  Ignorar
                </Button>
              </div>
            ) : null
          }
        />
        {listing.pagination && <Pagination {...listing.pagination} />}
        <p className="muted mt-4 mb-0 text-sm">
          Divergências de assinatura e situações desconhecidas exigem análise manual.
        </p>
      </FilterSectionLayout>
      {ignore && (
        <FormModal
          open
          onClose={() => setIgnore(null)}
          title="Ignorar divergência?"
          confirmLabel="Ignorar"
          loading={resolve.isPending}
          disabled={!note.trim()}
          onConfirm={() => resolve.mutate({ id: ignore.id, action: 'IGNORE', note })}
        >
          <Field label="Motivo" required>
            <Textarea
              aria-label="Motivo"
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
        </FormModal>
      )}
    </>
  );
}
