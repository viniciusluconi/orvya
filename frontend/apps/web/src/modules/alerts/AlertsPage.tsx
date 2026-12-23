import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ALERT_CATEGORY_LABEL, type AlertCategory } from '@orvya/shared';
import {
  Button,
  EmptyState,
  Icon,
  PageHeader,
  Pagination,
  Segmented,
  Skeleton,
  TabPanel,
  Tabs,
  useToast,
} from '@orvya/ui';
import { useRecordSelection } from '@/components/BulkTable';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { collectCursorResults } from '@/lib/bulkSelection';
import { usePagedQuery } from '@/lib/usePagedQuery';
import { useUrlState } from '@/lib/useUrlState';
import { useLiveEvents } from './live';
import { NotificationDays, NotificationItem } from './NotificationList';
import type { AlertRow } from './types';
import { useNotificationMarks } from './useNotificationMarks';

type TabKey = 'IMPORTANT' | 'ALL' | AlertCategory;
type ReadStatus = 'UNREAD' | 'READ';

const STATUS_LABEL: Record<ReadStatus, string> = { UNREAD: 'não lida', READ: 'lida' };
const emptyTitle = (tab: TabKey, status: ReadStatus) => {
  if (tab === 'IMPORTANT') return `Nenhuma notificação importante ${STATUS_LABEL[status]}`;
  return `Nenhuma notificação ${STATUS_LABEL[status]}${tab === 'ALL' ? '' : ' nesta categoria'}`;
};

const ORDER: AlertCategory[] = [
  'PUBLICATION',
  'MOVEMENT',
  'LAWSUIT',
  'TASK',
  'CALENDAR',
  'FINANCIAL',
  'CUSTOMER_PORTAL',
  'INTEGRATION',
  'OTHER',
];
/** O rótulo de Hoje, Ontem e Anteriores fica preso logo abaixo do cabeçalho do app, que é fixo. */
const BELOW_HEADER = 'top-[calc(var(--shell-top-offset,0px)+var(--shell-header-h))]';

/**
 * Notificações (doc 01 §3.18): abas por categoria, Não lidas ou Lidas, ações em lote e atualização em tempo real (SSE).
 * A lista é a do painel do sino, em grupos de Hoje, Ontem e Anteriores, com a caixa de seleção antes do ícone. O que
 * muda pela bolinha ou pelo importante fica no lugar até trocar de aba, de filtro ou de página, como no painel.
 */
export default function AlertsPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [tab, setTab] = useUrlState<TabKey>('tab', 'ALL', (value): value is TabKey =>
    ['ALL', 'IMPORTANT', ...ORDER].includes(value),
  );
  useLiveEvents();
  const [status, setStatus] = useUrlState<ReadStatus>(
    'status',
    'UNREAD',
    (value): value is ReadStatus => value === 'UNREAD' || value === 'READ',
  );
  const tabFilter = tab === 'IMPORTANT' ? { important: true } : tab === 'ALL' ? {} : { category: tab };
  const filter = { ...tabFilter, ...(status === 'UNREAD' ? { unread: true } : { read: true }) };
  const {
    query: q,
    rows,
    pagination,
  } = usePagedQuery({
    queryKey: ['alerts', 'list', filter],
    refetchInterval: 60_000,
    queryFn: (page, signal) =>
      api.get<{ items: AlertRow[]; nextCursor: string | null; total: number }>(
        '/alerts',
        { ...filter, ...page },
        { signal },
      ),
  });
  const marks = useNotificationMarks(rows);
  const { items, reset, refresh } = marks;
  const scope = JSON.stringify([filter, pagination.page, pagination.pageSize]);
  useEffect(() => {
    reset();
  }, [scope, reset]);
  // Depois das ações em lote, vale a situação do servidor.
  const reload = () => {
    reset();
    return refresh();
  };
  const selection = useRecordSelection({
    rows: items,
    rowKey: (row) => row.id,
    scope: filter,
    onComplete: reload,
    total: q.data?.total,
    loadAll: (signal) =>
      collectCursorResults(
        (cursor) =>
          api.get<{ items: AlertRow[]; nextCursor: string | null }>(
            '/alerts',
            { ...filter, cursor, limit: 100 },
            { signal },
          ),
        signal,
      ),
    actions: [
      {
        label: 'Marcar como lidas',
        one: 'Marcar como lida',
        when: (row) => !row.readAt,
        run: (row) => api.post(`/alerts/${row.id}/read`, { createdAt: row.createdAt }),
      },
      {
        label: 'Marcar como não lidas',
        one: 'Marcar como não lida',
        when: (row) => !!row.readAt,
        run: (row) => api.post(`/alerts/${row.id}/unread`, { createdAt: row.createdAt }),
      },
      {
        label: 'Marcar como importantes',
        one: 'Marcar como importante',
        when: (row) => !row.important,
        run: (row) => api.patch(`/alerts/${row.id}/important`, { important: true }),
      },
      {
        label: 'Remover dos importantes',
        when: (row) => row.important,
        run: (row) => api.patch(`/alerts/${row.id}/important`, { important: false }),
      },
    ],
  });
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  // Marcar todas da aba aberta: o aviso acompanha até o resultado.
  const markAll = async (path: string, loading: string, message: string) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    const toastId = toast.loading(loading);
    try {
      await api.post(path, tabFilter);
      toast.success(message, { id: toastId });
      void reload();
    } catch (e) {
      toast.error(errorMessage(e), { id: toastId });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <>
      <PageHeader title="Notificações" />
      <div className="mb-4 overflow-x-auto">
        <Tabs<TabKey>
          idPrefix="tabs-alertspage-1"
          ariaLabel="Categorias de notificações"
          value={tab}
          onChange={setTab}
          items={[
            { key: 'IMPORTANT', label: 'Importantes', icon: <Icon name="star" /> },
            { key: 'ALL', label: 'Todas', icon: <Icon name="bell" /> },
            ...ORDER.map((k) => ({ key: k as TabKey, label: ALERT_CATEGORY_LABEL[k] })),
          ]}
        />
      </div>
      <TabPanel idPrefix="tabs-alertspage-1" value={tab}>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Segmented<ReadStatus>
            ariaLabel="Filtrar por leitura"
            value={status}
            onChange={setStatus}
            options={[
              { value: 'UNREAD', label: 'Não lidas' },
              { value: 'READ', label: 'Lidas' },
            ]}
          />
          {status === 'UNREAD' ? (
            <Button
              variant="secondary"
              icon={<Icon name="check-double" />}
              disabled={!q.data?.total || busy}
              onClick={() =>
                void markAll(
                  '/alerts/read-all',
                  'Marcando notificações como lidas…',
                  'Notificações marcadas como lidas.',
                )
              }
            >
              Marcar todas como lidas
            </Button>
          ) : (
            <Button
              variant="secondary"
              icon={<Icon name="envelope" />}
              disabled={!q.data?.total || busy}
              onClick={() =>
                void markAll(
                  '/alerts/unread-all',
                  'Marcando notificações como não lidas…',
                  'Notificações marcadas como não lidas.',
                )
              }
            >
              Marcar todas como não lidas
            </Button>
          )}
        </div>
        {q.isError ? (
          <ErrorCard error={q.error} onRetry={() => q.refetch()} />
        ) : q.isLoading ? (
          <Skeleton height={64} count={5} />
        ) : !items.length ? (
          <EmptyState illustration="notifications" title={emptyTitle(tab, status)} />
        ) : (
          <>
            {selection.bar}
            {/* Na coluna das caixas de seleção das notificações; no celular, a lista vai de borda a borda, como o painel. */}
            <div className="mb-3 pl-4 max-md:pl-0">{selection.pageCheckbox}</div>
            <div className="border-t border-border max-md:-mx-4">
              <NotificationDays rows={items} stickyTop={BELOW_HEADER}>
                {(a) => (
                  <NotificationItem
                    key={a.id}
                    alert={a}
                    onOpen={() => marks.open(a, navigate)}
                    onToggleRead={() => marks.toggleRead(a)}
                    onToggleImportant={() => marks.toggleImportant(a)}
                    rowProps={selection.rowProps(a)}
                    selection={{
                      checked: selection.selected.includes(a.id),
                      disabled: selection.busy,
                      onChange: (checked) => selection.toggle(a, checked),
                    }}
                  />
                )}
              </NotificationDays>
            </div>
            <Pagination {...pagination} />
          </>
        )}
      </TabPanel>
    </>
  );
}
