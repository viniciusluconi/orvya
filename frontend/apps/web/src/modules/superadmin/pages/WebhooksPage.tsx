import { Tooltip, COLUMN_WIDTH } from '@orvya/ui';
import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon, Button, Card, DateInput, DescriptionList, Disclosure, Modal, PageHeader, Select, Skeleton, Toolbar, useConfirm, useToast, type ToastResult } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime, relative } from '@/lib/format';
import { AdminTable, apiQuery, ErrorCard, StatusBadge, TenantLink, useOperationToast, useQueryFilters, useSaPerms, type AdminPage, type OperationTracking } from '../ui';
import { FilterItem, WEBHOOK_EVENT_OPTIONS, webhookEventLabel } from '../billing/shared';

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
const STATUSES = ['RECEIVED', 'PROCESSED', 'IGNORED', 'IGNORED_STALE', 'FAILED'];
const STATUS_LABEL: Record<string, string> = { RECEIVED: 'Recebido', PROCESSED: 'Processado', IGNORED: 'Ignorado', IGNORED_STALE: 'Ignorado (fora de ordem)', FAILED: 'Falhou' };

export default function WebhooksPage() {
  const f = useQueryFilters(DEFAULTS);
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const { eventId, ...rest } = f.values;
  const query = apiQuery(rest);
  const q = useQuery({ queryKey: ['sa', 'webhooks', query], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<AdminPage<Evt>>('/superadmin/billing/webhook-events', query, { signal }), placeholderData: keepPreviousData, refetchInterval: query => query.state.data?.data.some(event => event.status === 'RECEIVED') ? 2000 : false });
  const health = useQuery({ queryKey: ['sa', 'asaas-status', 'webhook'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Health>('/superadmin/billing/asaas/webhook-status', undefined, { signal }), retry: false });

  // O reprocessamento devolve o evento já processado; se ainda estiver na fila, o mesmo aviso acompanha a situação.
  const [tracking, setTracking] = useState<OperationTracking | null>(null);
  const settled = (status: string): ToastResult => {
    if (status === 'PROCESSED') return { tone: 'success', message: 'Notificação processada.' };
    if (status === 'FAILED') return { tone: 'error', message: 'Não foi possível processar. Veja o erro no detalhe da notificação.' };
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
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Evt>(`/superadmin/billing/webhook-events/${tracking!.key}`, undefined, { signal }),
    enabled: !!tracking,
    refetchInterval: 2000,
  });
  useOperationToast(tracking, tracked.data?.id === tracking?.key ? tracked.data : undefined, {
    describe: (event) => (event.status === 'RECEIVED' ? { running: 'Processando notificação novamente…' } : settled(event.status)),
    whenLeaving: 'Notificação na fila de processamento. Acompanhe a situação na lista.',
    onSettled: () => setTracking(null),
  });
  const reprocessAll = useMutation({
    mutationFn: () => api.post<{ queued: number; remaining?: number }>('/superadmin/billing/webhook-events/reprocess-failed', apiQuery({ scope: f.values.scope, tenantId: f.values.tenantId, eventType: f.values.eventType, from: f.values.from, to: f.values.to })),
    onMutate: () => toast.loading('Processando notificações com falha…'),
    onSuccess: (r, _v, id) => {
      const sent = `${r.queued} ${r.queued === 1 ? 'notificação enviada' : 'notificações enviadas'} para processamento.`;
      if (!r.queued) toast.result({ tone: 'info', message: 'Nenhuma notificação com falha para os filtros atuais.' }, { id });
      else if (r.remaining) toast.warning(`${sent} Restam ${r.remaining}: repita a ação para continuar.`, { id });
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
  return (
    <>
      <PageHeader
        title="Notificações de pagamento"
        subtitle="Avisos automáticos que os provedores enviam ao Orvya a cada mudança em uma cobrança."
        actions={
          perms.canBilling ? (
            <Button
              variant="outline"
              icon={<Icon name="restart_alt" size={16} />}
              loading={reprocessAll.isPending}
              onClick={async () => {
                if (await confirm({ title: 'Processar novamente as notificações com falha?', message: 'As notificações com falha que atendem aos filtros atuais serão processadas outra vez.', confirmLabel: 'Processar' })) reprocessAll.mutate();
              }}
            >
              Processar falhas novamente
            </Button>
          ) : undefined
        }
      />
      <Card title="Recebimento das notificações" compact>
        {health.isLoading ? (
          <Skeleton count={2} />
        ) : health.isError ? (
          <span className="muted">Não foi possível consultar o provedor: {errorMessage(health.error)}</span>
        ) : h ? (
          <div className="row justify-between">
            <DescriptionList
              items={[
                ['Modo', h.mode === 'SIMULATED' ? 'Simulado' : h.mode === 'SANDBOX' ? 'Modo de testes' : 'Produção'],
                ['Envio pelo provedor', h.enabled === null ? '—' : h.interrupted ? 'Interrompido' : h.enabled ? 'Ativo' : 'Desativado'],
                ['Última notificação', h.lastEventAt ? `${dateTime(h.lastEventAt)} (${relative(h.lastEventAt)})` : 'Nenhum'],
                ['Falhas (24h)', <span key="f" className={h.failed24h ? 'text-destructive' : undefined}>{h.failed24h}</span>],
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
                  onClick={async () => { if (await confirm({ title: 'Liberar o envio no provedor?', message: 'Use quando o provedor tiver pausado o envio de notificações por falhas anteriores. As notificações pendentes voltam a ser enviadas.', confirmLabel: 'Liberar envio' })) removeBackoff.mutate(); }}
                >
                  Liberar envio no provedor
                </Button>
              )}
            </div>
          </div>
        ) : null}
      </Card>
      <div className="h-5" />
      <Toolbar className="items-end">
        <FilterItem label="Origem" width={150}>
          <Select aria-label="Origem" placeholder="Todas" value={f.values.scope} onChange={(e) => f.set({ scope: e.target.value })} options={[{ value: 'PLATFORM', label: 'Plataforma' }, { value: 'TENANT', label: 'Escritório' }]} />
        </FilterItem>
        <FilterItem label="Evento" width={240}>
          <Select aria-label="Evento" placeholder="Todos" value={f.values.eventType} onChange={(e) => f.set({ eventType: e.target.value })} options={WEBHOOK_EVENT_OPTIONS} />
        </FilterItem>
        <FilterItem label="Status">
          <Select aria-label="Status" placeholder="Todos" value={f.values.status} onChange={(e) => f.set({ status: e.target.value })} options={STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))} />
        </FilterItem>
        <FilterItem label="De" width={150}>
          <DateInput value={f.values.from || null} onChange={(v) => f.set({ from: v })} placeholder="dd/mm/aaaa" />
        </FilterItem>
        <FilterItem label="Até" width={150}>
          <DateInput value={f.values.to || null} onChange={(v) => f.set({ to: v })} placeholder="dd/mm/aaaa" />
        </FilterItem>
        {f.hasFilters && <Button variant="link" onClick={f.clear}>Limpar filtros</Button>}
      </Toolbar>
      <AdminTable<Evt>
        caption="Notificações de pagamento"
        query={q}
        filters={f}
        rowKey={(r) => r.id}
        onRowClick={(r) => f.set({ eventId: r.id }, false)}
        emptyText="Nenhuma notificação recebida ainda."
        columns={[
          { key: 'at', header: 'Recebido em', width: COLUMN_WIDTH.dateTime, render: (r) => dateTime(r.receivedAt) },
          { key: 'scope', header: 'Origem', width: COLUMN_WIDTH.short, render: (r) => (r.scope === 'PLATFORM' ? 'Plataforma' : r.tenant ? <TenantLink tenant={r.tenant} /> : 'Escritório') },
          { key: 'type', header: 'Evento', render: (r) => <Tooltip content={r.eventType}><span>{webhookEventLabel(r.eventType)}</span></Tooltip> },
          { key: 'status', header: 'Status', width: COLUMN_WIDTH.status, render: (r) => <StatusBadge kind="webhook" status={r.status} /> },
          { key: 'att', header: 'Tentativas', width: COLUMN_WIDTH.number, align: 'right', render: (r) => r.attempts },
          { key: 'err', header: 'Erro', render: (r) => (r.error ? <Tooltip content={r.error}><span>{r.error.slice(0, 60)}</span></Tooltip> : '') },
        ]}
        actions={(r) =>
          perms.canBilling && ['FAILED', 'IGNORED_STALE'].includes(r.status) ? (
            <Button size="sm" variant="outline" loading={reprocess.isPending && reprocess.variables === r.id} onClick={() => reprocess.mutate(r.id)}>
              Processar novamente
            </Button>
          ) : null
        }
      />
      {eventId && <EventModal id={eventId} onClose={() => f.set({ eventId: null }, false)} onReprocess={(id) => reprocess.mutate(id)} canBilling={perms.canBilling} pending={reprocess.isPending} />}
    </>
  );
}

function EventModal({ id, onClose, onReprocess, canBilling, pending }: { id: string; onClose: () => void; onReprocess: (id: string) => void; canBilling: boolean; pending: boolean }) {
  const q = useQuery({ queryKey: ['sa', 'webhook', id], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Evt>(`/superadmin/billing/webhook-events/${id}`, undefined, { signal }), refetchInterval: query => query.state.data?.status === 'RECEIVED' ? 2000 : false });
  const e = q.data;
  return (
    <Modal
      open
      onClose={onClose}
      title="Notificação de pagamento"
      width={720}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Fechar</Button>
          {canBilling && e && ['FAILED', 'IGNORED_STALE'].includes(e.status) && <Button loading={pending} onClick={() => onReprocess(e.id)}>Processar novamente</Button>}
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
              ['Origem', e.scope === 'PLATFORM' ? 'Plataforma' : e.tenant?.name ?? 'Escritório'],
              ['Enviado por', e.provider === 'ASAAS_RECONCILE' ? 'Conferência automática' : e.provider],
              ['Código do evento', e.externalId],
              ['Referência da cobrança', e.paymentRef ?? '—'],
              ['Status', <StatusBadge key="s" kind="webhook" status={e.status} />],
              ['Tentativas', e.attempts],
              ['Recebido em', dateTime(e.receivedAt)],
              ['Processado em', e.processedAt ? dateTime(e.processedAt) : '—'],
            ]}
          />
          {e.error && <p className="m-0 whitespace-pre-wrap text-destructive">{e.error}</p>}
          <Disclosure title="Conteúdo recebido (detalhes técnicos)">
            <pre className="m-0 max-h-90 overflow-auto rounded-md bg-muted p-4 text-sm" tabIndex={0}>
              {JSON.stringify(e.payload, null, 2)}
            </pre>
          </Disclosure>
        </div>
      ) : null}
    </Modal>
  );
}
