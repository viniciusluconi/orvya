import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { MovementHearingSuggestion } from '@orvya/shared';
import { Button, Counter, DRAWER_SLIDE, EmptyState, Icon, IconButton, Skeleton, TabPanel, Tabs, useToast } from '@orvya/ui';
import { closeButtonClass } from '@orvya/ui/lib/utils';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { NotificationDays, NotificationItem } from './NotificationList';
import type { AlertRow } from './types';
import { useAlertCounts } from './useAlertCounts';
import { useNotificationMarks } from './useNotificationMarks';

export type NotificationsTab = 'IMPORTANT' | 'UNREAD';

export const NOTIFICATIONS_PANEL_ID = 'notifications-panel';

const FILTER: Record<NotificationsTab, Record<string, boolean>> = { IMPORTANT: { important: true }, UNREAD: { unread: true } };
const EMPTY: Record<NotificationsTab, { title: string; description: string }> = {
  IMPORTANT: { title: 'Nenhuma notificação importante', description: 'Marque uma notificação como importante para encontrá-la aqui.' },
  UNREAD: { title: 'Tudo em dia', description: 'As novas notificações aparecem aqui assim que chegam.' },
};
const PAGE = 20;
/** Fora do painel, mas sem fechá-lo: avisos, menus e diálogos abertos por cima dele. */
const KEEP_OPEN = '[data-sonner-toaster], [data-radix-popper-content-wrapper], [role="dialog"], [role="alertdialog"], [role="menu"]';
/** Como as gavetas (`drawer-slide`): entra pela borda direita da tela e sai por ela. */
const ENTER = [{ transform: 'translateX(100%)' }, { transform: 'none' }];
const OUT = { transform: 'translateX(100%)' };

function canAnimate(node: HTMLElement) {
  return typeof node.animate === 'function' && !node.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Painel do sino do cabeçalho, à direita e logo abaixo do cabeçalho: entra deslizando pela borda direita da tela e sai
 * por ela, nos tempos das gavetas (`DRAWER_SLIDE`). Sem escurecer a página e sem título: as abas Importantes e Não
 * lidas e a lista compacta em grupos de Hoje, Ontem e Anteriores (ícone da categoria, título com a hora à direita,
 * vínculo e texto em até duas linhas cada e as sugestões de audiência), com a bolinha que marca como lida ou não lida
 * e o botão de importante em cada notificação. O que muda pela bolinha ou pelo importante fica no lugar, na nova
 * situação, até o painel fechar ou a aba mudar, para desfazer com outro clique. Fecha com Esc, com o clique fora dele,
 * ao abrir uma notificação e ao trocar de página.
 */
export function NotificationsPanel({ open, onClose, tab, onTab, anchor, onHearingSuggestion }: {
  open: boolean;
  onClose: (opts?: { restoreFocus?: boolean }) => void;
  tab: NotificationsTab;
  onTab: (tab: NotificationsTab) => void;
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

  // Entrada: da borda direita até o lugar; o foco vai para a aba escolhida.
  useLayoutEffect(() => {
    const node = panel.current;
    if (!open || !mounted || !node) return;
    node.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
    if (!canAnimate(node)) return;
    const animation = node.animate(ENTER, DRAWER_SLIDE.enter);
    return () => animation.cancel();
  }, [open, mounted]);

  // Saída: volta para fora da tela pela direita; só então sai da página.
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
    const animation = node.animate([{ transform: getComputedStyle(node).transform }, OUT], { ...DRAWER_SLIDE.exit, fill: 'forwards' });
    animation.finished.then(finish, finish);
    // Numa aba em segundo plano a animação não anda: o painel sai mesmo assim.
    const fallback = setTimeout(finish, DRAWER_SLIDE.exit.duration + 400);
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
      if (!target || panel.current?.contains(target) || anchor.current?.contains(target) || target.closest(KEEP_OPEN)) return;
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
    queryKey: ['alerts', 'panel', tab],
    queryFn: ({ pageParam, signal }) => api.get<{ items: AlertRow[]; nextCursor: string | null; total: number }>('/alerts', { ...FILTER[tab], limit: PAGE, ...(pageParam ? { cursor: pageParam } : {}) }, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: mounted,
    refetchInterval: open ? 60_000 : false,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((page) => page.items) ?? [], [list.data]);
  // Notificações marcadas pela bolinha ou pelo importante nesta abertura: continuam na lista até fechar ou trocar de aba.
  const marks = useNotificationMarks(rows);
  const { items, reset, refresh } = marks;

  // Recomeça ao abrir e ao trocar de aba; ao fechar, a lista fica como está até o painel sair.
  useEffect(() => {
    if (open) reset();
  }, [open, tab, reset]);

  // Vale para a aba aberta, como na página de notificações: em Importantes, só as importantes.
  const markAllRead = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api.post('/alerts/read-all', tab === 'IMPORTANT' ? { important: true } : {});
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
  const c = counts.data;
  const badge = (n?: number) => (n ? <span className="ml-1 inline-flex"><Counter value={n} red /></span> : undefined);
  const empty = EMPTY[tab];
  const unreadHere = items.some((a) => !a.readAt) || (tab === 'IMPORTANT' && !!c?.important);

  // Sem portal: renderizado dentro do cabeçalho, herda as medidas da casca (`--shell-header-h`, `--shell-top-offset`). A
  // moldura corta o painel na borda direita enquanto ele entra e sai.
  return (
    <div data-slot="notifications-panel-frame" className="pointer-events-none fixed top-[calc(var(--shell-top-offset,0px)+var(--shell-header-h))] right-0 bottom-0 z-30 w-full overflow-hidden sm:w-[28rem]">
      <div
        ref={panel}
        id={NOTIFICATIONS_PANEL_ID}
        role="dialog"
        aria-modal="false"
        aria-label="Notificações"
        className="pointer-events-auto flex h-full min-h-0 flex-col border-l border-border bg-background"
      >
        <div className="flex h-12 flex-none items-stretch gap-1 border-b border-border pr-2 pl-1.5">
          <Tabs<NotificationsTab>
            idPrefix={NOTIFICATIONS_PANEL_ID}
            ariaLabel="Notificações"
            value={tab}
            onChange={onTab}
            className="min-w-0 flex-1 [&_[data-slot=tabs-list]]:h-full [&_[data-slot=tabs-list]]:border-b-0"
            items={[
              { key: 'IMPORTANT', label: 'Importantes', badge: badge(c?.important) },
              { key: 'UNREAD', label: 'Não lidas', badge: badge(c?.unread) },
            ]}
          />
          <div className="flex flex-none items-center">
            <IconButton label="Marcar todas como lidas" size="icon-sm" variant="ghost" disabled={busy || !unreadHere} onClick={() => void markAllRead()}>
              <Icon name="done_all" />
            </IconButton>
            <IconButton label="Preferências de notificação" size="icon-sm" variant="ghost" onClick={() => go('/app/profile/notifications')}>
              <Icon name="settings" />
            </IconButton>
            <Button variant="ghost" size="icon-sm" className={closeButtonClass} aria-label="Fechar notificações" onClick={() => onClose({ restoreFocus: true })}>
              <Icon name="close" />
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <TabPanel idPrefix={NOTIFICATIONS_PANEL_ID} value={tab}>
            {list.isError ? (
              <div className="p-4"><ErrorCard error={list.error} onRetry={() => list.refetch()} /></div>
            ) : list.isLoading ? (
              <div className="p-4"><Skeleton height={64} count={5} /></div>
            ) : !items.length ? (
              <div className="px-4 py-10"><EmptyState compact illustration="notifications" title={empty.title} description={empty.description} /></div>
            ) : (
              <>
                <NotificationDays rows={items}>
                  {(a) => (
                    <NotificationItem
                      key={a.id}
                      alert={a}
                      onOpen={() => marks.open(a, go)}
                      onToggleRead={() => marks.toggleRead(a)}
                      onToggleImportant={() => marks.toggleImportant(a)}
                      onHearingSuggestion={(suggestion) => onHearingSuggestion(a, suggestion)}
                    />
                  )}
                </NotificationDays>
                {list.hasNextPage && (
                  <div className="p-3 text-center">
                    <Button variant="ghost" size="sm" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Mostrar mais</Button>
                  </div>
                )}
              </>
            )}
          </TabPanel>
        </div>

        <div className="border-t border-border p-2">
          <Button variant="ghost" className="w-full" onClick={() => go('/app/alerts')}>Ver todas as notificações</Button>
        </div>
      </div>
    </div>
  );
}
