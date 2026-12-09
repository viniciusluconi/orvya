import { Tooltip, COLUMN_WIDTH } from '@orvya/ui';
import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Icon,
  activeFilters,
  Button,
  Card,
  Chip,
  CodeBlock,
  DateInput,
  DescriptionList,
  Disclosure,
  FilterButton,
  FilterChips,
  FilterSection,
  Modal,
  Pagination,
  Select,
  Skeleton,
  Table,
  Toolbar,
  useConfirm,
  useToast,
  type FilterGroup,
  type ToastResult,
} from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { date, dateTime, relative } from '@/lib/format';
import {
  adminListing,
  apiQuery,
  ErrorCard,
  StatusBadge,
  TenantLink,
  useOperationToast,
  useQueryFilters,
  useSaPerms,
  type AdminPage,
  type OperationTracking,
} from '../../ui';
import { WEBHOOK_EVENT_OPTIONS, webhookEventLabel } from '../../billing/shared';
import { FilterSectionLayout } from '../../kit';

// Notificações de pagamento (webhooks do provedor) — doc 06 §A.9.5.

interface Evt {
  id: string;
  provider: string;
  scope: 'PLATFORM' | 'TENANT';
  tenant: { id: string; name: string } | null;
  eventType: string;
  externalId: string;
  paymentRef: string | null;
  status: string;
  attempts: number;
  error: string | null;
  receivedAt: string;
  processedAt: string | null;
  payload?: unknown;
}
interface Health {
  mode: string;
  enabled: boolean | null;
  interrupted: boolean | null;
  lastEventAt: string | null;
  failed24h: number;
}

const DEFAULTS = { scope: '', tenantId: '', eventType: '', status: '', from: '', to: '', eventId: '' };
/** A situação fica no menu lateral, não nos filtros: "Limpar filtros" a mantém. */
const KEEP = ['status'];
const STATUSES = ['RECEIVED', 'PROCESSED', 'IGNORED', 'IGNORED_STALE', 'FAILED'];
const STATUS_LABEL: Record<string, string> = {
  RECEIVED: 'Recebido',
  PROCESSED: 'Processado',
  IGNORED: 'Ignorado',
  IGNORED_STALE: 'Ignorado (fora de ordem)',
  FAILED: 'Falhou',
};
const STATUS_GROUP: FilterGroup = {
  key: 'status',
  title: 'Situação',
  allLabel: 'Todas as situações',
  options: STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] })),
};
const GROUPS: FilterGroup[] = [
  {
    key: 'scope',
    title: 'Origem',
    allLabel: 'Todas as origens',
    options: [
      { value: 'PLATFORM', label: 'Plataforma' },
      { value: 'TENANT', label: 'Escritório' },
    ],
  },
];
const FIELD_KEYS = ['eventType', 'from', 'to'] as const;
const periodText = (from?: string, to?: string) =>
  from && to
    ? `${date(from)} a ${date(to)}`
    : from
      ? `a partir de ${date(from)}`
      : to
        ? `até ${date(to)}`
        : '';

/** Evento (lista longa, num seletor) e período de recebimento no painel único de filtros. */
function webhookFields(draft: Record<string, string>, set: (patch: Record<string, string>) => void) {
  return (
    <>
      <FilterSection title="Evento">
        <Select
          aria-label="Evento"
          placeholder="Todos os eventos"
          value={draft.eventType}
          onChange={(e) => set({ eventType: e.target.value })}
          options={WEBHOOK_EVENT_OPTIONS}
        />
      </FilterSection>
      <FilterSection title="Recebimento">
        <div className="grid grid-cols-2 gap-2">
          <DateInput
            aria-label="Recebidas a partir de"
            placeholder="De"
            value={draft.from || null}
            onChange={(v) => set({ from: v ?? '' })}
          />
          <DateInput
            aria-label="Recebidas até"
            placeholder="Até"
            value={draft.to || null}
            onChange={(v) => set({ to: v ?? '' })}
          />
        </div>
      </FilterSection>
    </>
  );
}

/** Notificações de pagamento recebidas dos provedores, separadas por situação no menu lateral, com falhas para reprocessar. */
export function WebhooksPanel() {
  const f = useQueryFilters(DEFAULTS, KEEP);
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const { eventId, ...rest } = f.values;
  const query = apiQuery(rest);
  const q = useQuery({
    queryKey: ['sa', 'webhooks', query],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<AdminPage<Evt>>('/superadmin/billing/webhook-events', query, { signal }),
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      query.state.data?.data.some((event) => event.status === 'RECEIVED') ? 2000 : false,
  });
  const health = useQuery({
    queryKey: ['sa', 'asaas-status', 'webhook'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Health>('/superadmin/billing/asaas/webhook-status', undefined, { signal }),
    retry: false,
  });
  // A situação do menu lateral não conta como filtro: sem notificações nela, o vazio diz isso, e não que nada chegou.
  const listing = adminListing(q, f, {
    title: f.values.status ? 'Nenhuma notificação nesta situação' : 'Nenhuma notificação recebida ainda',
    illustration: 'notifications',
  });

  // O reprocessamento devolve o evento já processado; se ainda estiver na fila, o mesmo aviso acompanha a situação.
  const [tracking, setTracking] = useState<OperationTracking | null>(null);
  const settled = (status: string): ToastResult => {
    if (status === 'PROCESSED') return { tone: 'success', message: 'Notificação processada.' };
    if (status === 'FAILED')
      return { tone: 'error', message: 'Não foi possível processar. Veja o erro no detalhe da notificação.' };
    return { tone: 'info', message: `Notificação ${STATUS_LABEL[status]?.toLowerCase() ?? 'ignorada'}.` };
  };
  const reprocess = useMutation({
    mutationFn: (id: string) => api.post<Evt | null>(`/superadmin/billing/webhook-events/${id}/reprocess`),
    onMutate: () => toast.loading('Processando notificação novamente…'),
    onSuccess: (r, eventId, id) => {
      if (r?.status && r.status !== 'RECEIVED') toast.result(settled(r.status), { id });
      else setTracking({ key: eventId, toastId: id });
      qc.invalidateQueries({ queryKey: ['sa', 'webhooks'] });
      qc.invalidateQueries({ queryKey: ['sa', 'webhook'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const tracked = useQuery({
    queryKey: ['sa', 'webhook', 'tracking', tracking?.key],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Evt>(`/superadmin/billing/webhook-events/${tracking!.key}`, undefined, { signal }),
    enabled: !!tracking,
    refetchInterval: 2000,
  });
  useOperationToast(tracking, tracked.data?.id === tracking?.key ? tracked.data : undefined, {
    describe: (event) =>
      event.status === 'RECEIVED' ? { running: 'Processando notificação novamente…' } : settled(event.status),
    whenLeaving: 'Notificação na fila de processamento. Acompanhe a situação na lista.',
    onSettled: () => setTracking(null),
  });
  const reprocessAll = useMutation({
    mutationFn: () =>
      api.post<{ queued: number; remaining?: number }>(
        '/superadmin/billing/webhook-events/reprocess-failed',
        apiQuery({
          scope: f.values.scope,
          tenantId: f.values.tenantId,
          eventType: f.values.eventType,
          from: f.values.from,
          to: f.values.to,
        }),
      ),
    onMutate: () => toast.loading('Processando notificações com falha…'),
    onSuccess: (r, _v, id) => {
      const sent = `${r.queued} ${r.queued === 1 ? 'notificação enviada' : 'notificações enviadas'} para processamento.`;
      if (!r.queued)
        toast.result(
          { tone: 'info', message: 'Nenhuma notificação com falha para os filtros atuais.' },
          { id },
        );
      else if (r.remaining)
        toast.warning(`${sent} Restam ${r.remaining}: repita a ação para continuar.`, { id });
      else toast.success(`${sent} Confira a situação na lista.`, { id });
      qc.invalidateQueries({ queryKey: ['sa', 'webhooks'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const removeBackoff = useMutation({
    mutationFn: () => api.post('/superadmin/billing/asaas/remove-backoff'),
    onMutate: () => toast.loading('Liberando o envio no provedor…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Envio liberado no provedor.', { id });
      health.refetch();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });

  const h = health.data;
  const received = periodText(f.values.from, f.values.to);
  const applied =
    activeFilters(GROUPS, f.values).length + [f.values.eventType, received].filter(Boolean).length;
  return (
    <>
      {perms.canBilling && (
        <div className="mb-4 flex justify-end">
          <Button
            variant="outline"
            icon={<Icon name="undo-alt" />}
            loading={reprocessAll.isPending}
            onClick={async () => {
              if (
                await confirm({
                  title: 'Processar novamente as notificações com falha?',
                  message:
                    'As notificações com falha que atendem aos filtros atuais serão processadas outra vez.',
                  confirmLabel: 'Processar',
                })
              )
                reprocessAll.mutate();
            }}
          >
            Processar falhas novamente
          </Button>
        </div>
      )}
      <Card title="Recebimento das notificações" compact>
        {health.isLoading ? (
          <Skeleton count={2} />
        ) : health.isError ? (
          <span className="muted">Não foi possível consultar o provedor: {errorMessage(health.error)}</span>
        ) : h ? (
          <div className="row justify-between">
            <DescriptionList
              items={[
                [
                  'Modo',
                  h.mode === 'SIMULATED' ? 'Simulado' : h.mode === 'SANDBOX' ? 'Modo de testes' : 'Produção',
                ],
                [
                  'Envio pelo provedor',
                  h.enabled === null
                    ? '—'
                    : h.interrupted
                      ? 'Interrompido'
                      : h.enabled
                        ? 'Ativo'
                        : 'Desativado',
                ],
                [
                  'Última notificação',
                  h.lastEventAt ? `${dateTime(h.lastEventAt)} (${relative(h.lastEventAt)})` : 'Nenhum',
                ],
                [
                  'Falhas (24h)',
                  <span key="f" className={h.failed24h ? 'text-destructive' : undefined}>
                    {h.failed24h}
                  </span>,
                ],
              ]}
            />
            <div className="row">
              <Button variant="outline" size="sm" onClick={() => health.refetch()}>
                Verificar no provedor
              </Button>
              {perms.canBilling && h.mode !== 'SIMULATED' && (
                <Button
                  variant="outline"
                  size="sm"
                  loading={removeBackoff.isPending}
                  onClick={async () => {
                    if (
                      await confirm({
                        title: 'Liberar o envio no provedor?',
                        message:
                          'Use quando o provedor tiver pausado o envio de notificações por falhas anteriores. As notificações pendentes voltam a ser enviadas.',
                        confirmLabel: 'Liberar envio',
                      })
                    )
                      removeBackoff.mutate();
                  }}
                >
                  Liberar envio no provedor
                </Button>
              )}
            </div>
          </div>
        ) : null}
      </Card>
      <div className="h-5" />
      <FilterSectionLayout
        group={STATUS_GROUP}
        value={f.values.status}
        onChange={(status) => f.set({ status })}
      >
        <Toolbar>
          <FilterButton
            title="Filtros das notificações"
            groups={GROUPS}
            fields={webhookFields}
            fieldKeys={FIELD_KEYS}
            value={f.values}
            count={applied}
            onApply={(next) => f.set(next)}
          />
          {f.hasFilters && (
            <Button variant="link" size="sm" onClick={f.clear}>
              Limpar filtros
            </Button>
          )}
        </Toolbar>
        <FilterChips
          className="-mt-2 mb-4"
          groups={GROUPS}
          value={f.values}
          onRemove={(key) => f.set({ [key]: null })}
        >
          {f.values.eventType && (
            <Chip
              filter
              onRemove={() => f.set({ eventType: null })}
            >{`Evento: ${webhookEventLabel(f.values.eventType)}`}</Chip>
          )}
          {received && (
            <Chip filter onRemove={() => f.set({ from: null, to: null })}>{`Recebimento: ${received}`}</Chip>
          )}
        </FilterChips>
        <Table<Evt>
          caption="Notificações de pagamento"
          {...listing.table}
          rowKey={(r) => r.id}
          onRowClick={(r) => f.set({ eventId: r.id }, false)}
          rowLabel={(r) => `Ver notificação: ${webhookEventLabel(r.eventType)} de ${dateTime(r.receivedAt)}`}
          actionsVisibility="always"
          columns={[
            {
              key: 'at',
              header: 'Recebido em',
              width: COLUMN_WIDTH.dateTime,
              render: (r) => dateTime(r.receivedAt),
            },
            {
              key: 'scope',
              header: 'Origem',
              width: COLUMN_WIDTH.short,
              render: (r) =>
                r.scope === 'PLATFORM' ? (
                  'Plataforma'
                ) : r.tenant ? (
                  <TenantLink tenant={r.tenant} />
                ) : (
                  'Escritório'
                ),
            },
            {
              key: 'type',
              header: 'Evento',
              render: (r) => (
                <Tooltip content={r.eventType}>
                  <span>{webhookEventLabel(r.eventType)}</span>
                </Tooltip>
              ),
            },
            {
              key: 'status',
              header: 'Status',
              width: COLUMN_WIDTH.status,
              render: (r) => <StatusBadge kind="webhook" status={r.status} />,
            },
            {
              key: 'att',
              header: 'Tentativas',
              width: COLUMN_WIDTH.number,
              align: 'right',
              render: (r) => r.attempts,
            },
            {
              key: 'err',
              header: 'Erro',
              render: (r) =>
                r.error ? (
                  <Tooltip content={r.error}>
                    <span>{r.error.slice(0, 60)}</span>
                  </Tooltip>
                ) : (
                  ''
                ),
            },
          ]}
          actions={(r) =>
            perms.canBilling && ['FAILED', 'IGNORED_STALE'].includes(r.status) ? (
              <Button
                size="sm"
                variant="outline"
                loading={reprocess.isPending && reprocess.variables === r.id}
                onClick={() => reprocess.mutate(r.id)}
              >
                Processar novamente
              </Button>
            ) : null
          }
        />
        {listing.pagination && <Pagination {...listing.pagination} />}
      </FilterSectionLayout>
      {eventId && (
        <EventModal
          id={eventId}
          onClose={() => f.set({ eventId: null }, false)}
          onReprocess={(id) => reprocess.mutate(id)}
          canBilling={perms.canBilling}
          pending={reprocess.isPending}
        />
      )}
    </>
  );
}

function EventModal({
  id,
  onClose,
  onReprocess,
  canBilling,
  pending,
}: {
  id: string;
  onClose: () => void;
  onReprocess: (id: string) => void;
  canBilling: boolean;
  pending: boolean;
}) {
  const q = useQuery({
    queryKey: ['sa', 'webhook', id],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Evt>(`/superadmin/billing/webhook-events/${id}`, undefined, { signal }),
    refetchInterval: (query) => (query.state.data?.status === 'RECEIVED' ? 2000 : false),
  });
  const e = q.data;
  return (
    <Modal
      open
      onClose={onClose}
      title="Notificação de pagamento"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
          {canBilling && e && ['FAILED', 'IGNORED_STALE'].includes(e.status) && (
            <Button loading={pending} onClick={() => onReprocess(e.id)}>
              Processar novamente
            </Button>
          )}
        </>
      }
    >
      {q.isLoading ? (
        <Skeleton count={6} />
      ) : q.isError ? (
        <ErrorCard error={q.error} onRetry={q.refetch} />
      ) : e ? (
        <div className="stack-sm">
          <DescriptionList
            items={[
              ['Evento', webhookEventLabel(e.eventType)],
              ['Origem', e.scope === 'PLATFORM' ? 'Plataforma' : (e.tenant?.name ?? 'Escritório')],
              ['Enviado por', e.provider === 'ASAAS_RECONCILE' ? 'Conferência automática' : e.provider],
              ['Código do evento', e.externalId],
              ['Referência da cobrança', e.paymentRef ?? '—'],
              ['Status', <StatusBadge key="s" kind="webhook" status={e.status} />],
              ['Tentativas', e.attempts],
              ['Recebido em', dateTime(e.receivedAt)],
              ['Processado em', e.processedAt ? dateTime(e.processedAt) : '—'],
            ]}
          />
          {e.error && (
            <p className="m-0 whitespace-pre-wrap text-destructive [overflow-wrap:anywhere]">{e.error}</p>
          )}
          <Disclosure title="Conteúdo recebido (detalhes técnicos)">
            <CodeBlock label="Conteúdo recebido" className="max-h-90">
              {JSON.stringify(e.payload, null, 2)}
            </CodeBlock>
          </Disclosure>
        </div>
      ) : null}
    </Modal>
  );
}
