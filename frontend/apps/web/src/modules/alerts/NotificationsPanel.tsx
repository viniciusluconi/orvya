import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ALERT_CATEGORY_LABEL, type MovementHearingSuggestion } from '@orvya/shared';
import { Button, EmptyState, Modal, Skeleton, Tooltip, useToast } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { AlertContext } from './AlertContext';
import { alertTime, formatAlertText } from './alertPresentation';
import { HearingSuggestions } from './HearingSuggestions';
import { NotificationDays, NotificationReadButton } from './NotificationList';
import type { AlertRow } from './types';
import { useAlertCounts } from './useAlertCounts';
import { useNotificationMarks } from './useNotificationMarks';

const PAGE = 20;
/** Folga, em px, para considerar que a rolagem chegou ao fim da lista (arredondamento do navegador). */
const END_TOLERANCE = 2;
/** Recuo lateral do painel: o do cabeçalho, dos rótulos e dos cartões. */
const INSET = 'px-4 sm:px-6';
/** Cabeçalho do painel mais alto que o das outras gavetas: o título e, embaixo, os dois botões. */
const HEADER =
  '[&_[data-slot=drawer-header]]:items-start [&_[data-slot=drawer-header]]:pt-4 [&_[data-slot=drawer-header]]:pb-4 sm:[&_[data-slot=drawer-header]]:px-6 sm:[&_[data-slot=drawer-header]]:pt-6';

/**
 * Notificação do painel: a categoria em cinza, o título, a mensagem e o vínculo, sem repetir o que a mensagem já diz; à
 * direita, a hora e a bolinha que troca entre lida e não lida. O cartão inteiro abre a notificação, e a lida fica em cinza.
 */
function PanelItem({
  alert: a,
  onOpen,
  onToggleRead,
  onHearingSuggestion,
}: {
  alert: AlertRow;
  onOpen: () => void;
  onToggleRead: () => void;
  onHearingSuggestion: (suggestion: MovementHearingSuggestion) => void;
}) {
  const unread = !a.readAt;
  const title = formatAlertText(a.title);
  const body = a.body && formatAlertText(a.body);
  return (
    <li
      data-unread={unread || undefined}
      className={cn(
        'group/alert relative border-b border-border py-3.5 text-sm transition-colors hover:bg-list-hover',
        INSET,
      )}
    >
      <div className="flex min-w-0 items-start gap-4">
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <div className="text-xs text-muted-foreground">{ALERT_CATEGORY_LABEL[a.category]}</div>
          {/* O título é o botão e cobre o cartão inteiro; a bolinha e a sugestão de audiência ficam acima dele. */}
          <button
            type="button"
            className="cursor-pointer bg-transparent p-0 text-left outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
            onClick={onOpen}
          >
            <span
              className={cn(
                'line-clamp-2',
                unread ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground',
              )}
            >
              {unread && <span className="sr-only">Não lida: </span>}
              {title}
            </span>
          </button>
        </div>
        <div className="relative z-1 -my-1.5 -mr-1.5 flex shrink-0 items-center gap-1">
          <Tooltip content={dateTime(a.createdAt)}>
            <time
              tabIndex={-1}
              dateTime={a.createdAt}
              className="text-xs whitespace-nowrap text-muted-foreground tabular-nums"
            >
              {alertTime(a.createdAt)}
            </time>
          </Tooltip>
          <NotificationReadButton
            unread={unread}
            notificationTitle={title}
            className="size-7 pointer-coarse:size-9"
            onClick={onToggleRead}
          />
        </div>
      </div>
      <div className="mt-0.5 min-w-0 leading-snug [overflow-wrap:anywhere]">
        {body && (
          <p
            className={cn(
              'm-0 line-clamp-2 whitespace-pre-line',
              unread ? 'text-foreground' : 'text-muted-foreground',
            )}
          >
            {body}
          </p>
        )}
        <AlertContext
          alert={a}
          shown={`${title} ${body ?? ''}`}
          className="line-clamp-2 text-muted-foreground"
        />
      </div>
      {!!a.matter && !!a.hearingSuggestions?.length && (
        <div className="relative z-1 mt-2 w-fit max-w-full">
          <HearingSuggestions alert={a} onSelect={onHearingSuggestion} />
        </div>
      )}
    </li>
  );
}

/**
 * Painel do sino: gaveta de 420 px à direita, da altura da tela, com "Marcar todas como lidas" e "Ver todas" sob o título
 * e as notificações em grupos de Hoje, Ontem e Anteriores. A página seguinte carrega quando a rolagem chega ao fim. Fecha
 * com o X, com Esc, com o clique fora, ao abrir uma notificação e ao trocar de página.
 */
export function NotificationsPanel({
  open,
  onClose,
  onHearingSuggestion,
}: {
  open: boolean;
  onClose: () => void;
  /** A sugestão de audiência abre o formulário ou a revisão fora do painel, que fecha antes. */
  onHearingSuggestion: (alert: AlertRow, suggestion: MovementHearingSuggestion) => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const counts = useAlertCounts();
  const [busy, setBusy] = useState(false);
  const list = useInfiniteQuery({
    queryKey: ['alerts', 'panel', 'ALL'],
    queryFn: ({ pageParam, signal }) =>
      api.get<{ items: AlertRow[]; nextCursor: string | null; total: number }>(
        '/alerts',
        { limit: PAGE, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: open,
    refetchInterval: open ? 60_000 : false,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((page) => page.items) ?? [], [list.data]);
  // Notificações marcadas pela bolinha nesta abertura: continuam no lugar até fechar.
  const marks = useNotificationMarks(rows);
  const { items, reset, refresh } = marks;

  // Próxima página só quando a rolagem chega ao fim da lista (ou quando a lista nem chega a encher o painel).
  const content = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  const canLoadMore = open && hasNextPage && !list.isFetching && !list.isError;
  useEffect(() => {
    const el = content.current?.closest<HTMLElement>('[data-slot="modal-body"]');
    if (!el || !canLoadMore) return;
    const onScroll = () => {
      if (el.scrollHeight - el.scrollTop - el.clientHeight <= END_TOLERANCE) void fetchNextPage();
    };
    if (el.scrollHeight <= el.clientHeight) void fetchNextPage();
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [rows, canLoadMore, fetchNextPage]);

  // Recomeça a cada abertura.
  useEffect(() => {
    if (open) reset();
  }, [open, reset]);

  const markAllRead = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api.post('/alerts/read-all', {});
      reset();
      toast.success('Notificações marcadas como lidas.');
      await refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  const go = (path: string) => {
    onClose();
    navigate(path);
  };

  const unreadHere = items.some((a) => !a.readAt) || !!counts.data?.unread;

  return (
    <Modal
      open={open}
      onClose={onClose}
      placement="drawer"
      width={420}
      title="Notificações"
      smallTitle
      unpadded
      dividers
      className={HEADER}
      headerExtra={
        <>
          <Button
            variant="outline"
            size="xs"
            disabled={busy || !unreadHere}
            onClick={() => void markAllRead()}
          >
            Marcar todas como lidas
          </Button>
          <Button variant="outline" size="xs" onClick={() => go('/app/alerts')}>
            Ver todas
          </Button>
        </>
      }
    >
      <div ref={content}>
        {list.isError && !list.isFetchNextPageError ? (
          <div className="p-4 sm:p-6">
            <ErrorCard error={list.error} onRetry={() => list.refetch()} />
          </div>
        ) : list.isLoading ? (
          <div className="p-4 sm:p-6">
            <Skeleton height={96} count={5} />
          </div>
        ) : !items.length ? (
          !list.isFetchNextPageError &&
          !hasNextPage && (
            <div className={cn('py-10', INSET)}>
              <EmptyState compact illustration="notifications" title="Tudo em dia" />
            </div>
          )
        ) : (
          <NotificationDays rows={items} labelClassName={cn('border-b-0 bg-muted font-semibold', INSET)}>
            {(a) => (
              <PanelItem
                key={a.id}
                alert={a}
                onOpen={() => marks.open(a, go)}
                onToggleRead={() => marks.toggleRead(a)}
                onHearingSuggestion={(suggestion) => onHearingSuggestion(a, suggestion)}
              />
            )}
          </NotificationDays>
        )}
        {list.isFetchNextPageError && !isFetchingNextPage && (
          <div className="p-4 sm:p-6">
            <ErrorCard
              title="Não foi possível carregar mais notificações."
              error={list.error}
              onRetry={() => fetchNextPage()}
            />
          </div>
        )}
        {isFetchingNextPage && (
          <div role="status" aria-label="Carregando mais notificações" className="p-4 sm:p-6">
            <Skeleton height={96} count={2} />
          </div>
        )}
      </div>
    </Modal>
  );
}
