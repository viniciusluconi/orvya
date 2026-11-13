import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { ALERT_CATEGORY_LABEL, type MovementHearingSuggestion } from '@orvya/shared';
import { Button, Counter, DRAWER_SLIDE, EmptyState, Icon, IconButton, Skeleton, TabPanel, Tabs, Tooltip, useToast } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { dateTime, relative } from '@/lib/format';
import { AlertContext } from './AlertContext';
import { ALERT_ICON } from './alertIcons';
import { formatAlertText } from './alertPresentation';
import { HearingSuggestions } from './HearingSuggestions';
import type { AlertRow } from './types';
import { useAlertCounts } from './useAlertCounts';

export type NotificationsTab = 'IMPORTANT' | 'UNREAD' | 'READ';

export const NOTIFICATIONS_PANEL_ID = 'notifications-panel';

const FILTER: Record<NotificationsTab, Record<string, boolean>> = { IMPORTANT: { important: true }, UNREAD: { unread: true }, READ: { read: true } };
const EMPTY: Record<NotificationsTab, { title: string; description: string }> = {
  IMPORTANT: { title: 'Nenhuma notificação importante', description: 'Marque uma notificação como importante para encontrá-la aqui.' },
  UNREAD: { title: 'Tudo em dia', description: 'As novas notificações aparecem aqui assim que chegam.' },
  READ: { title: 'Nenhuma notificação lida', description: 'As notificações abertas ou marcadas como lidas ficam aqui.' },
};
const PAGE = 20;
/** Fora do painel, mas sem fechá-lo: avisos, menus e diálogos abertos por cima dele. */
const KEEP_OPEN = '[data-sonner-toaster], [data-radix-popper-content-wrapper], [role="dialog"], [role="alertdialog"], [role="menu"]';
const ENTER = [{ transform: 'translateY(-100%)', opacity: 0 }, { transform: 'none', opacity: 1 }];
const OUT = { transform: 'translateY(-100%)', opacity: 0 };

function canAnimate(node: HTMLElement) {
  return typeof node.animate === 'function' && !node.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Painel do sino do cabeçalho, à direita e logo abaixo do cabeçalho: abre deslizando de cima para baixo, de trás do
 * cabeçalho, com fade, e fecha pelo mesmo caminho, nos tempos das gavetas (`DRAWER_SLIDE`). Sem escurecer a página e sem
 * título: as abas Importantes, Não lidas e Lidas, a lista com as mesmas informações da página de notificações (vínculo,
 * texto, categoria, hora e as sugestões de audiência) e as ações rápidas de cada item. Fecha com Esc, com o clique fora
 * dele, ao abrir uma notificação e ao trocar de página.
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
  const qc = useQueryClient();
  const toast = useToast();
  const counts = useAlertCounts();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setMounted(true);
  }, [open]);

  // Entrada: de trás do cabeçalho até o lugar, com fade; o foco vai para a aba escolhida.
  useLayoutEffect(() => {
    const node = panel.current;
    if (!open || !mounted || !node) return;
    node.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
    if (!canAnimate(node)) return;
    const animation = node.animate(ENTER, DRAWER_SLIDE.enter);
    return () => animation.cancel();
  }, [open, mounted]);

  // Saída: volta para trás do cabeçalho e some; só então sai da página.
  useEffect(() => {
    if (open || !mounted) return;
    const node = panel.current;
    if (!node || !canAnimate(node)) {
      setMounted(false);
      return;
    }
    const style = getComputedStyle(node);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      setMounted(false);
    };
    const animation = node.animate([{ transform: style.transform, opacity: Number(style.opacity) }, OUT], { ...DRAWER_SLIDE.exit, fill: 'forwards' });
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
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const total = list.data?.pages[0]?.total ?? 0;

  const refresh = () => qc.invalidateQueries({ queryKey: ['alerts'] });
  const act = async (fn: () => Promise<unknown>, success?: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      if (success) toast.success(success);
      await refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  const openAlert = (a: AlertRow) => {
    if (!a.readAt) void api.post(`/alerts/${a.id}/read`, { createdAt: a.createdAt }).then(refresh).catch((error) => toast.error(errorMessage(error)));
    if (a.link) {
      onClose();
      navigate(a.link);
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

  // Sem portal: renderizado dentro do cabeçalho, herda as medidas da casca (`--shell-header-h`, `--shell-top-offset`). A
  // moldura recorta o painel na borda de baixo do cabeçalho, e ele sai de trás dele; a folga da esquerda deixa a sombra.
  return (
    <div data-slot="notifications-panel-frame" className="pointer-events-none fixed top-[calc(var(--shell-top-offset,0px)+var(--shell-header-h))] right-0 bottom-0 z-30 w-full overflow-hidden sm:w-[calc(28rem+1.5rem)] sm:pl-6">
      <div
        ref={panel}
        id={NOTIFICATIONS_PANEL_ID}
        role="dialog"
        aria-modal="false"
        aria-label="Notificações"
        className="pointer-events-auto flex h-full min-h-0 flex-col border-l border-border bg-background shadow-[-8px_0_24px_-12px_rgb(0_0_0/0.18)]"
      >
        <div className="flex items-center gap-1 border-b border-border pr-2">
          <Tabs<NotificationsTab>
            idPrefix={NOTIFICATIONS_PANEL_ID}
            small
            ariaLabel="Notificações"
            value={tab}
            onChange={onTab}
            className="min-w-0 flex-1 [&_[data-slot=tabs-list]]:border-b-0"
            items={[
              { key: 'IMPORTANT', label: 'Importantes', badge: badge(c?.important) },
              { key: 'UNREAD', label: 'Não lidas', badge: badge(c?.unread) },
              { key: 'READ', label: 'Lidas' },
            ]}
          />
          {tab === 'UNREAD' && (
            <IconButton label="Marcar todas como lidas" size="icon-sm" variant="ghost" disabled={busy || !total} onClick={() => void act(() => api.post('/alerts/read-all', {}), 'Notificações marcadas como lidas.')}>
              <Icon name="done_all" />
            </IconButton>
          )}
          <IconButton label="Preferências de notificação" size="icon-sm" variant="ghost" onClick={() => go('/app/profile/notifications')}>
            <Icon name="settings" />
          </IconButton>
          <IconButton label="Fechar notificações" size="icon-sm" variant="ghost" onClick={() => onClose({ restoreFocus: true })}>
            <Icon name="close" />
          </IconButton>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <TabPanel idPrefix={NOTIFICATIONS_PANEL_ID} value={tab}>
            {list.isError ? (
              <div className="p-4"><ErrorCard error={list.error} onRetry={() => list.refetch()} /></div>
            ) : list.isLoading ? (
              <div className="p-4"><Skeleton height={56} count={4} /></div>
            ) : !items.length ? (
              <div className="px-4 py-10"><EmptyState compact illustration="notifications" title={empty.title} description={empty.description} /></div>
            ) : (
              <>
                <ul className="m-0 list-none p-0" aria-label="Lista de notificações">
                  {items.map((a) => (
                    <li
                      key={a.id}
                      data-unread={!a.readAt || undefined}
                      className={cn('group/alert relative flex min-w-0 items-start gap-3 border-b border-border px-4 py-3 hover:bg-list-hover', !a.readAt && 'bg-list-selected')}
                    >
                      <span aria-hidden className="mt-0.5 inline-flex size-8 flex-none items-center justify-center rounded-full bg-muted text-muted-foreground group-data-[unread]/alert:bg-accent group-data-[unread]/alert:text-primary-text">
                        <Icon name={ALERT_ICON[a.category] ?? ALERT_ICON.OTHER} size="sm" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <button type="button" className="flex w-full min-w-0 cursor-pointer flex-col items-stretch gap-0.5 rounded-sm bg-transparent p-0 text-left focus-visible:outline-2 focus-visible:outline-ring" onClick={() => openAlert(a)}>
                          <span className="inline-flex min-w-0 items-start gap-2 text-sm [overflow-wrap:anywhere] text-foreground group-data-[unread]/alert:font-semibold">
                            {!a.readAt && <span className="mt-1.5 size-2 flex-none rounded-full bg-primary-action"><span className="sr-only">Não lida: </span></span>}
                            <span className="min-w-0">{formatAlertText(a.title)}</span>
                          </span>
                          <AlertContext alert={a} className="text-sm [overflow-wrap:anywhere] text-foreground" />
                          {a.body && <span className="line-clamp-3 text-sm whitespace-pre-wrap [overflow-wrap:anywhere] text-muted-foreground">{formatAlertText(a.body)}</span>}
                          <span className="text-xs text-muted-foreground">
                            {ALERT_CATEGORY_LABEL[a.category]} · <Tooltip content={dateTime(a.createdAt)}><time dateTime={a.createdAt}>{relative(a.createdAt)}</time></Tooltip>
                          </span>
                        </button>
                        <HearingSuggestions alert={a} onSelect={(suggestion) => onHearingSuggestion(a, suggestion)} />
                      </div>
                      <div className="flex flex-none items-center opacity-0 transition-opacity group-hover/alert:opacity-100 group-focus-within/alert:opacity-100 pointer-coarse:opacity-100 [@media(hover:none)]:opacity-100">
                        <IconButton label={a.important ? 'Remover dos importantes' : 'Marcar como importante'} variant="ghost" size="icon-xs" disabled={busy} onClick={() => void act(() => api.patch(`/alerts/${a.id}/important`, { important: !a.important }))}>
                          <Icon name="priority_high" className={a.important ? 'text-destructive' : undefined} />
                        </IconButton>
                        <IconButton label={a.readAt ? 'Marcar como não lida' : 'Marcar como lida'} variant="ghost" size="icon-xs" disabled={busy} onClick={() => void act(() => api.post(`/alerts/${a.id}/${a.readAt ? 'unread' : 'read'}`, { createdAt: a.createdAt }))}>
                          <Icon name={a.readAt ? 'mail' : 'drafts'} />
                        </IconButton>
                      </div>
                    </li>
                  ))}
                </ul>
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
