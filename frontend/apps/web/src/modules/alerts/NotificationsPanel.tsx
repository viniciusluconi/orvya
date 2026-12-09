import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject, type UIEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ALERT_CATEGORY_LABEL, type MovementHearingSuggestion } from '@orvya/shared';
import { Button, EmptyState, Icon, Skeleton, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { AlertContext } from './AlertContext';
import { ALERT_ICON } from './alertIcons';
import { formatAlertText } from './alertPresentation';
import { HearingSuggestions } from './HearingSuggestions';
import { NotificationReadButton } from './NotificationList';
import type { AlertRow } from './types';
import { useAlertCounts } from './useAlertCounts';
import { useNotificationMarks } from './useNotificationMarks';

export const NOTIFICATIONS_PANEL_ID = 'notifications-panel';

const PAGE = 20;
/** Folga, em px, para considerar que a rolagem chegou ao fim da lista (arredondamento do navegador). */
const END_TOLERANCE = 2;
/** Fora do painel, mas sem fechá-lo: avisos, menus e diálogos abertos por cima dele. */
const KEEP_OPEN =
  '[data-sonner-toaster], [data-radix-popper-content-wrapper], [role="dialog"], [role="alertdialog"], [role="menu"]';
/**
 * Abertura e fechamento pelo mesmo caminho, o de um painel suspenso: aparece descendo 4 px e some subindo os mesmos
 * 4 px, com esmaecimento, em 150 ms com a curva de saída `cubic-bezier(0, 0, 0.2, 1)` (o `ease-out` do Tailwind).
 */
const ABOVE = { opacity: 0, transform: 'translateY(-4px)' };
const HIDDEN = ABOVE;
const SHOWN = { opacity: 1, transform: 'none' };
const ENTER_MOTION = { duration: 150, easing: 'cubic-bezier(0, 0, 0.2, 1)' };
const MOTION = ENTER_MOTION;

function canAnimate(node: HTMLElement) {
  return (
    typeof node.animate === 'function' &&
    !node.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
}

/** Tempo relativo como no Efí: "Agora", "Há 5 min", "Há 8 horas", "Há 1 dia"; depois de 30 dias, a data. */
function ago(at: string, now: number = Date.now()) {
  const minutes = Math.floor((now - new Date(at).getTime()) / 60_000);
  if (minutes < 1) return 'Agora';
  if (minutes < 60) return `Há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Há ${hours} ${hours === 1 ? 'hora' : 'horas'}`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `Há ${days} ${days === 1 ? 'dia' : 'dias'}`;
  return dateTime(at).slice(0, 10);
}

/**
 * Item no padrão do Efí: à esquerda o título (14 px, semibold, numa linha), o vínculo e o texto (14 px; o texto em
 * Grafite, com as quebras preservadas e até duas linhas; o que não couber termina em reticências), a sugestão de
 * audiência e o link "Visualizar" com o ícone da categoria; à direita o botão de leitura e, embaixo, o tempo relativo.
 * Não lida em Bruma, com o raio padrão das superfícies (`--radius`); sem borda em volta de cada uma (desde 08/12/2026).
 * Divisória, a linha no recuo do conteúdo embaixo de cada notificação lida: a lida não tem fundo que a delimite,
 * então a linha é a borda dela; a não lida não ganha linha, o fundo Bruma já a delimita.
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
  return (
    <li
      data-unread={unread || undefined}
      className="group/alert relative rounded-lg data-[unread]:bg-primary-soft"
    >
      <div className="flex gap-3 p-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <button
            type="button"
            className="min-w-0 cursor-pointer bg-transparent p-0 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onClick={onOpen}
          >
            <h4 className="m-0 truncate text-sm leading-[17.5px] font-medium text-foreground">
              {unread && <span className="sr-only">Não lida: </span>}
              {title}
              <span className="sr-only"> · {ALERT_CATEGORY_LABEL[a.category]}</span>
            </h4>
            <AlertContext alert={a} className="mt-1 block truncate text-sm leading-snug text-foreground" />
            {a.body && (
              <p className="m-0 mt-1 line-clamp-2 text-sm leading-snug font-normal whitespace-pre-line [overflow-wrap:anywhere] text-muted-foreground">
                {formatAlertText(a.body)}
              </p>
            )}
          </button>
          {!!a.matter && !!a.hearingSuggestions?.length && (
            <div className="mt-2">
              <HearingSuggestions alert={a} onSelect={onHearingSuggestion} />
            </div>
          )}
          {a.link && (
            <button
              type="button"
              className="mt-2 inline-flex w-fit cursor-pointer items-center gap-2 bg-transparent p-0 text-sm text-primary hover:text-primary-text-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onClick={onOpen}
            >
              Visualizar
              {/* 14 px, dois degraus abaixo do texto de 14 px: o ícone da categoria só acompanha o link (29/11/2026). */}
              <Icon name={ALERT_ICON[a.category] ?? ALERT_ICON.OTHER} className="size-3.5!" aria-hidden />
            </button>
          )}
        </div>
        <div className="flex flex-none flex-col items-end gap-2">
          <NotificationReadButton unread={unread} notificationTitle={title} onClick={onToggleRead} />
          <time
            dateTime={a.createdAt}
            title={dateTime(a.createdAt)}
            className="mt-auto text-xs whitespace-nowrap text-muted-foreground tabular-nums"
          >
            {ago(a.createdAt)}
          </time>
        </div>
      </div>
      {!unread && <div aria-hidden className="absolute inset-x-3 bottom-0 border-b border-border" />}
    </li>
  );
}

/**
 * Painel do sino do cabeçalho no padrão do Efí, com a paleta do Orvya: flutuante e descolado das bordas, ancorado no
 * sino à direita, logo abaixo do cabeçalho, com 448 px no desktop e 8 px de margem em volta de tudo, cantos no raio
 * dos painéis suspensos (`--radius-floating`), borda fina e a sombra dos dropdowns (`--shadow-floating`). A altura é
 * a do conteúdo, com teto a 16 px da base da janela (a lista rola dentro); nada de altura total de gaveta. Dentro,
 * 16 px de respiro (8 px à direita, com a barra de rolagem estável), o título "Notificações" (20 px) com "Marcar
 * todas como lidas | Ver todas" à direita e a lista de todas as notificações, as não lidas em destaque; a página
 * seguinte carrega quando a rolagem chega ao fim da lista. Abre descendo 4 px em 150 ms e fecha pelo caminho inverso.
 * Fecha com o clique fora dele, com o sino, com Esc, ao abrir uma notificação e ao trocar de página.
 */
export function NotificationsPanel({
  open,
  onClose,
  anchor,
  onHearingSuggestion,
}: {
  open: boolean;
  onClose: (opts?: { restoreFocus?: boolean }) => void;
  /** O botão do sino: o clique nele não conta como "fora", e o foco volta para ele ao fechar com Esc. */
  anchor: RefObject<HTMLElement | null>;
  /** A sugestão de audiência abre o formulário ou a revisão fora do painel, que fecha antes. */
  onHearingSuggestion: (alert: AlertRow, suggestion: MovementHearingSuggestion) => void;
}) {
  const [mounted, setMounted] = useState(open);
  const panel = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const toast = useToast();
  const counts = useAlertCounts();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setMounted(true);
  }, [open]);

  // Entrada: desce de cima e aparece; o foco vai para o painel.
  useLayoutEffect(() => {
    const node = panel.current;
    if (!open || !mounted || !node) return;
    node.focus({ preventScroll: true });
    if (!canAnimate(node)) return;
    const animation = node.animate([ABOVE, SHOWN], ENTER_MOTION);
    return () => animation.cancel();
  }, [open, mounted]);

  // Saída: sobe 4 px e some, o inverso da entrada; só então sai da página.
  useEffect(() => {
    if (open || !mounted) return;
    const node = panel.current;
    if (!node || !canAnimate(node)) {
      setMounted(false);
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      setMounted(false);
    };
    const animation = node.animate([SHOWN, HIDDEN], { ...MOTION, fill: 'forwards' });
    animation.finished.then(finish, finish);
    // Numa aba em segundo plano a animação não anda: o painel sai mesmo assim.
    const fallback = setTimeout(finish, MOTION.duration + 400);
    return () => {
      clearTimeout(fallback);
      animation.cancel();
    };
  }, [open, mounted]);

  // Esc fecha (e devolve o foco ao sino); o clique fora fecha sem mexer no foco.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target as Element | null;
      if (target?.closest(KEEP_OPEN) && !panel.current?.contains(target)) return;
      onClose({ restoreFocus: true });
    };
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (
        !target ||
        panel.current?.contains(target) ||
        anchor.current?.contains(target) ||
        target.closest(KEEP_OPEN)
      )
        return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown, true);
    };
  }, [open, onClose, anchor]);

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
    enabled: mounted,
    refetchInterval: open ? 60_000 : false,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((page) => page.items) ?? [], [list.data]);
  // Notificações marcadas pela caixa nesta abertura: continuam no lugar até fechar.
  const marks = useNotificationMarks(rows);
  const { items, reset, refresh } = marks;

  // Próxima página só quando a rolagem chega ao fim da lista (ou quando a lista nem chega a encher o painel).
  const scroller = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  const canLoadMore = open && hasNextPage && !list.isFetching && !list.isError;
  const loadMore = () => {
    if (canLoadMore) void fetchNextPage();
  };
  const onListScroll = (event: UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight <= END_TOLERANCE) loadMore();
  };
  useEffect(() => {
    const el = scroller.current;
    if (el && canLoadMore && el.scrollHeight <= el.clientHeight) void fetchNextPage();
  }, [rows, canLoadMore, fetchNextPage]);

  // Recomeça ao abrir; ao fechar, a lista fica como está até o painel sair.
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

  if (!mounted) return null;
  const unreadHere = items.some((a) => !a.readAt) || !!counts.data?.unread;

  // Sem portal: renderizado dentro do cabeçalho, herda as medidas da casca (`--shell-header-h`, `--shell-top-offset`).
  return (
    <div
      data-slot="notifications-panel-frame"
      className="pointer-events-none fixed inset-x-0 top-[calc(var(--shell-top-offset,0px)+var(--shell-header-h))] z-30 m-2 sm:left-auto sm:w-[28rem]"
    >
      <div
        ref={panel}
        id={NOTIFICATIONS_PANEL_ID}
        role="dialog"
        aria-modal="false"
        aria-labelledby={`${NOTIFICATIONS_PANEL_ID}-title`}
        tabIndex={-1}
        className="pointer-events-auto flex max-h-[calc(100dvh-var(--shell-top-offset,0px)-var(--shell-header-h)-1rem)] min-h-0 flex-col rounded-floating border border-border bg-popover py-4 pr-2 pl-4 text-popover-foreground shadow-(--shadow-floating)! outline-none"
      >
        <div className="mb-5 flex flex-none flex-wrap items-center gap-x-3 gap-y-1 pr-2">
          <h3
            id={`${NOTIFICATIONS_PANEL_ID}-title`}
            className="m-0 min-w-0 flex-1 font-heading text-xl leading-7 text-foreground"
          >
            Notificações
          </h3>
          {/* "Marcar todas como lidas | Ver todas", no botão de texto (ghost sm) com 8 px de lado para caberem ao
              lado do título; sem espaço, descem para a linha de baixo. As margens negativas mantêm o texto alinhado à
              direita e a altura do cabeçalho. */}
          <div className="-my-[5px] -mr-2 ml-auto flex flex-none items-center">
            <Button
              variant="ghost"
              size="sm"
              className="px-2"
              disabled={busy || !unreadHere}
              onClick={() => void markAllRead()}
            >
              Marcar todas como lidas
            </Button>
            <span aria-hidden className="h-4 w-px bg-border" />
            <Button variant="ghost" size="sm" className="px-2" onClick={() => go('/app/alerts')}>
              Ver todas
            </Button>
          </div>
        </div>

        <div
          ref={scroller}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1 [scrollbar-gutter:stable]"
          onScroll={onListScroll}
        >
          {list.isError && !list.isFetchNextPageError ? (
            <ErrorCard error={list.error} onRetry={() => list.refetch()} />
          ) : list.isLoading ? (
            <Skeleton height={96} count={5} />
          ) : !items.length ? (
            !list.isFetchNextPageError &&
            !hasNextPage && (
              <div className="py-10">
                <EmptyState compact illustration="notifications" title="Tudo em dia" />
              </div>
            )
          ) : (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {items.map((a) => (
                <PanelItem
                  key={a.id}
                  alert={a}
                  onOpen={() => marks.open(a, go)}
                  onToggleRead={() => marks.toggleRead(a)}
                  onHearingSuggestion={(suggestion) => onHearingSuggestion(a, suggestion)}
                />
              ))}
            </ul>
          )}
          {list.isFetchNextPageError && !isFetchingNextPage && (
            <ErrorCard
              title="Não foi possível carregar mais notificações."
              error={list.error}
              onRetry={() => fetchNextPage()}
            />
          )}
          {isFetchingNextPage && (
            <div role="status" aria-label="Carregando mais notificações" className="pt-3">
              <Skeleton height={96} count={2} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
