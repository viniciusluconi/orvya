import { useUrlState } from '@/lib/useUrlState';
import { collectCursorResults } from '@/lib/bulkSelection';
import { useRecordSelection } from '@/components/BulkTable';
import { Tooltip } from '@orvya/ui';
import { TabPanel } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { usePagedQuery } from '@/lib/usePagedQuery';
import { useRef, useState, type ReactNode } from 'react';
import { ALERT_CATEGORY_LABEL, type AlertCategory } from '@orvya/shared';
import { Checkbox, Icon, Button, Counter, EmptyState, IconButton, PageHeader, Pagination, Segmented, Skeleton, Tabs, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime, relative } from '@/lib/format';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { cn } from '@orvya/ui/lib/utils';
import { useLiveEvents } from './live';
import type { AlertRow } from './types';
import { useAlertCounts } from './useAlertCounts';
import { HearingSuggestions } from './HearingSuggestions';
import { formatAlertText } from './alertPresentation';
import { AlertContext } from './AlertContext';

type TabKey = 'IMPORTANT' | 'ALL' | AlertCategory;
type ReadStatus = 'UNREAD' | 'READ';

const STATUS_LABEL: Record<ReadStatus, string> = { UNREAD: 'não lida', READ: 'lida' };
const emptyTitle = (tab: TabKey, status: ReadStatus) => {
  if (tab === 'IMPORTANT') return `Nenhuma notificação importante ${STATUS_LABEL[status]}`;
  return `Nenhuma notificação ${STATUS_LABEL[status]}${tab === 'ALL' ? '' : ' nesta categoria'}`;
};

const ICON: Record<AlertCategory, ReactNode> = {
  PUBLICATION: <Icon name="description" size="md" />,
  MOVEMENT: <Icon name="trending_up" size="md" />,
  LAWSUIT: <Icon name="folder" size="md" />,
  TASK: <Icon name="checklist" size="md" />,
  CALENDAR: <Icon name="calendar_month" size="md" />,
  FINANCIAL: <Icon name="paid" size="md" />,
  CUSTOMER_PORTAL: <Icon name="group" size="md" />,
  INTEGRATION: <Icon name="power" size="md" />,
  OTHER: <Icon name="notifications" size="md" />,
};
const ORDER: AlertCategory[] = ['PUBLICATION', 'MOVEMENT', 'LAWSUIT', 'TASK', 'CALENDAR', 'FINANCIAL', 'CUSTOMER_PORTAL', 'INTEGRATION', 'OTHER'];

/** Notificações (doc 01 §3.18): abas por categoria, marcar como lida/importante, atualização em tempo real (SSE). */
export default function AlertsPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useUrlState<TabKey>('tab', 'ALL', (value): value is TabKey => ['ALL', 'IMPORTANT', ...ORDER].includes(value));
  useLiveEvents();
  const counts = useAlertCounts();
  const [status, setStatus] = useUrlState<ReadStatus>('status', 'UNREAD', (value): value is ReadStatus => value === 'UNREAD' || value === 'READ');
  const tabFilter = tab === 'IMPORTANT' ? { important: true } : tab === 'ALL' ? {} : { category: tab };
  const filter = { ...tabFilter, ...(status === 'UNREAD' ? { unread: true } : { read: true }) };
  const { query: q, rows: items, pagination } = usePagedQuery({
    queryKey: ['alerts', 'list', filter],
    refetchInterval: 60_000,
    queryFn: (page, signal) => api.get<{ items: AlertRow[]; nextCursor: string | null; total: number }>('/alerts', { ...filter, ...page }, { signal }),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['alerts'] });
  const selection = useRecordSelection({ rows: items, rowKey: row => row.id, scope: filter, onComplete: refresh, total: q.data?.total,
    loadAll: signal => collectCursorResults(cursor => api.get<{ items: AlertRow[]; nextCursor: string | null }>('/alerts', { ...filter, cursor, limit: 100 }, { signal }), signal), actions: [
    { label: 'Marcar como lidas', when: row => !row.readAt, run: row => api.post(`/alerts/${row.id}/read`, { createdAt: row.createdAt }) },
    { label: 'Marcar como não lidas', when: row => !!row.readAt, run: row => api.post(`/alerts/${row.id}/unread`, { createdAt: row.createdAt }) },
    { label: 'Marcar como importantes', when: row => !row.important, run: row => api.patch(`/alerts/${row.id}/important`, { important: true }) },
    { label: 'Remover dos importantes', when: row => row.important, run: row => api.patch(`/alerts/${row.id}/important`, { important: false }) },
  ] });
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  // Marcar um alerta (lido/importante) é instantâneo; com `loading` (ações em lote), o aviso acompanha até o resultado.
  const run = async (fn: () => Promise<unknown>, message = 'Notificação atualizada.', loading?: string) => {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    const toastId = loading ? toast.loading(loading) : undefined;
    try {
      await fn();
      toast.success(message, { id: toastId });
      refresh();
    } catch (e) {
      toast.error(errorMessage(e), { id: toastId });
    } finally { lock.current = false; setBusy(false); }
  };
  const c = counts.data;
  const badge = (n?: number) => (n ? <span className="ml-1 inline-flex"><Counter value={n} red /></span> : undefined);
  const openAlert = (a: AlertRow) => {
    if (!a.readAt) api.post(`/alerts/${a.id}/read`, { createdAt: a.createdAt }).then(refresh).catch((error) => toast.error(errorMessage(error)));
    if (a.link) navigate(a.link);
  };
  return (
    <>
      <PageHeader
        title="Notificações"
      />
      <div className="mb-4 overflow-x-auto">
        <Tabs<TabKey> idPrefix="tabs-alertspage-1"
          small
          ariaLabel="Categorias de notificações"
          value={tab}
          onChange={setTab}
          items={[
            { key: 'IMPORTANT', label: 'Importantes', badge: badge(c?.important) },
            { key: 'ALL', label: 'Todas', badge: badge(c?.unread) },
            ...ORDER.map((k) => ({ key: k as TabKey, label: ALERT_CATEGORY_LABEL[k], badge: badge(c?.byCategory[k]) })),
          ]}
        />
      </div><TabPanel idPrefix="tabs-alertspage-1" value={tab}>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented<ReadStatus> ariaLabel="Filtrar por leitura" value={status} onChange={setStatus} options={[{ value: 'UNREAD', label: 'Não lidas' }, { value: 'READ', label: 'Lidas' }]} />
        {status === 'UNREAD' ? (
          <Button variant="secondary" icon={<Icon name="done_outline" />} disabled={!q.data?.total || busy} onClick={() => run(() => api.post('/alerts/read-all', tabFilter), 'Notificações marcadas como lidas.', 'Marcando notificações como lidas…')}>
            Marcar todas como lidas
          </Button>
        ) : (
          <Button variant="secondary" icon={<Icon name="mail" />} disabled={!q.data?.total || busy} onClick={() => run(() => api.post('/alerts/unread-all', tabFilter), 'Notificações marcadas como não lidas.', 'Marcando notificações como não lidas…')}>
            Marcar todas como não lidas
          </Button>
        )}
      </div>
      {q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : q.isLoading ? (
        <Skeleton height={64} count={5} />
      ) : !items.length ? (
        <EmptyState illustration="notifications" title={emptyTitle(tab, status)} description={status === 'UNREAD' ? 'Novas notificações aparecerão aqui quando estiverem disponíveis.' : 'As notificações marcadas como lidas aparecerão aqui.'} />
      ) : (
        <>
          {selection.bar}
          <div className="mb-3">{selection.pageCheckbox}</div>
          <ul className="m-0 list-none border-t border-border p-0">
            {items.map((a) => (
              <li key={a.id} data-unread={!a.readAt || undefined} className={cn('group/alert flex min-h-[var(--size-table-row-h)] min-w-0 items-start gap-3 border-b border-border px-[var(--size-list-inset)] py-3 hover:bg-list-hover max-sm:px-3', !a.readAt && 'bg-list-selected')}>
                <div className="pt-2"><Checkbox aria-label={`Selecionar ${a.title}`} checked={selection.selected.includes(a.id)} disabled={selection.busy} onCheckedChange={checked => selection.toggle(a, checked === true)} /></div>
                {/* Ícone só decorativo (a categoria aparece no texto): no celular sai para o texto ganhar largura. */}
                <span className="inline-flex size-9 flex-none items-center justify-center rounded-full bg-muted text-muted-foreground group-data-[unread]/alert:bg-accent group-data-[unread]/alert:text-primary-text max-sm:hidden" aria-hidden>{ICON[a.category] ?? ICON.OTHER}</span>
                <div className="min-w-0 flex-1">
                <ShadButton variant="ghost" className="h-auto w-full min-w-0 flex-1 flex-col items-stretch justify-start gap-1 px-1 py-0 text-left whitespace-normal hover:bg-transparent" onClick={() => openAlert(a)}>
                  <span className="inline-flex min-w-0 flex-wrap items-center gap-2 text-sm [overflow-wrap:anywhere] text-foreground group-data-[unread]/alert:font-semibold">
                    {!a.readAt && <span className="size-2 flex-none rounded-full bg-primary-action"><span className="sr-only">Não lida: </span></span>}
                    {formatAlertText(a.title)}
                  </span>
                  <AlertContext alert={a} className="text-sm font-semibold whitespace-normal [overflow-wrap:anywhere] text-foreground" />
                  {a.body && <span className="text-sm font-normal whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground">{formatAlertText(a.body)}</span>}
                  <span className="text-sm font-normal text-muted-foreground">
                    {ALERT_CATEGORY_LABEL[a.category]} - <Tooltip content={dateTime(a.createdAt)}><time dateTime={a.createdAt}>{relative(a.createdAt).replace(/(\d) (h|min)\b/g, '$1$2')}</time></Tooltip>
                  </span>
                </ShadButton>
                <HearingSuggestions alert={a} />
                </div>
                <div className="list-actions pointer-events-none flex-none translate-x-2 opacity-0 group-hover/alert:pointer-events-auto group-hover/alert:translate-x-0 group-hover/alert:opacity-100 group-focus-within/alert:pointer-events-auto group-focus-within/alert:translate-x-0 group-focus-within/alert:opacity-100 max-md:pointer-events-auto max-md:translate-x-0 max-md:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:translate-x-0 pointer-coarse:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:translate-x-0 [@media(hover:none)]:opacity-100">
                  <IconButton label={a.important ? 'Remover dos importantes' : 'Marcar como importante'} variant="ghost" disabled={busy} onClick={() => run(() => api.patch(`/alerts/${a.id}/important`, { important: !a.important }))} size="icon-sm">
                    <Icon name="priority_high" className={a.important ? 'text-destructive' : undefined} />
                  </IconButton>
                   <IconButton label={a.readAt ? 'Marcar como não lida' : 'Marcar como lida'} variant="ghost" disabled={busy} onClick={() => run(() => api.post(`/alerts/${a.id}/${a.readAt ? 'unread' : 'read'}`, { createdAt: a.createdAt }))} size="icon-sm">
                    {a.readAt ? <Icon name="mail" /> : <Icon name="drafts" />}
                  </IconButton>
                </div>
              </li>
            ))}
          </ul>
          <Pagination {...pagination} />
        </>
      )}
    </TabPanel></>
  );
}
