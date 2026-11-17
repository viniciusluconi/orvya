import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { ALERT_CATEGORY_LABEL, type MovementHearingSuggestion } from '@orvya/shared';
import { Button, Counter, DRAWER_SLIDE, EmptyState, Icon, IconButton, Skeleton, TabPanel, Tabs, Tooltip, useToast } from '@orvya/ui';
import { closeButtonClass, cn } from '@orvya/ui/lib/utils';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { AlertContext } from './AlertContext';
import { ALERT_ICON } from './alertIcons';
import { ALERT_DAY_LABEL, alertDay, alertTime, formatAlertText, type AlertDay } from './alertPresentation';
import { HearingSuggestions } from './HearingSuggestions';
import type { AlertRow } from './types';
import { useAlertCounts } from './useAlertCounts';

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
/** Nome de cada grupo de data para leitores de tela (o rótulo visível fica oculto para eles). */
const DAY_LIST_LABEL: Record<AlertDay, string> = { TODAY: 'Notificações de hoje', YESTERDAY: 'Notificações de ontem', OLDER: 'Notificações anteriores' };
/** Visível com o mouse sobre a notificação, com o foco nela e sempre nas telas de toque, que não têm hover. */
const ON_HOVER = 'opacity-0 transition-opacity group-hover/alert:opacity-100 group-focus-within/alert:opacity-100 pointer-coarse:opacity-100 [@media(hover:none)]:opacity-100';

function canAnimate(node: HTMLElement) {
  return typeof node.animate === 'function' && !node.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** Lista do servidor com as notificações alteradas nesta abertura no mesmo lugar, já na nova situação. */
function withChanges(rows: AlertRow[], changed: ReadonlyMap<string, AlertRow>): AlertRow[] {
  if (!changed.size) return rows;
  const listed = new Set(rows.map((row) => row.id));
  const merged = rows.map((row) => {
    const change = changed.get(row.id);
    return change ? { ...row, readAt: change.readAt, important: change.important } : row;
  });
  const left = [...changed.values()].filter((row) => !listed.has(row.id));
  return left.length ? [...merged, ...left].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : merged;
}

/** Notificações (das mais novas para as mais antigas) em grupos seguidos de Hoje, Ontem e Anteriores. */
function byDay(rows: AlertRow[]): { day: AlertDay; rows: AlertRow[] }[] {
  const now = Date.now();
  const groups: { day: AlertDay; rows: AlertRow[] }[] = [];
  for (const row of rows) {
    const day = alertDay(row.createdAt, now);
    const last = groups.at(-1);
    if (last?.day === day) last.rows.push(row);
    else groups.push({ day, rows: [row] });
  }
  return groups;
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
  const qc = useQueryClient();
  const toast = useToast();
  const counts = useAlertCounts();
  const [busy, setBusy] = useState(false);
  // Notificações marcadas pela bolinha ou pelo importante nesta abertura: continuam na lista até fechar ou trocar de aba.
  const [changed, setChanged] = useState<ReadonlyMap<string, AlertRow>>(() => new Map());
  const pending = useRef(new Set<string>());

  useEffect(() => {
    if (open) setMounted(true);
  }, [open]);

  // Recomeça ao abrir e ao trocar de aba; ao fechar, a lista fica como está até o painel sair.
  useEffect(() => {
    if (open) setChanged(new Map());
  }, [open, tab]);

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
  const items = useMemo(() => withChanges(list.data?.pages.flatMap((page) => page.items) ?? [], changed), [list.data, changed]);
  const groups = useMemo(() => byDay(items), [items]);

  const refresh = () => qc.invalidateQueries({ queryKey: ['alerts'] });
  // A notificação muda na hora; se a API recusar, volta como estava.
  const change = async (a: AlertRow, patch: Partial<Pick<AlertRow, 'readAt' | 'important'>>, request: () => Promise<unknown>) => {
    if (pending.current.has(a.id)) return;
    pending.current.add(a.id);
    setChanged((map) => new Map(map).set(a.id, { ...a, ...patch }));
    try {
      await request();
      await refresh();
    } catch (error) {
      setChanged((map) => new Map(map).set(a.id, a));
      toast.error(errorMessage(error));
    } finally {
      pending.current.delete(a.id);
    }
  };
  const toggleRead = (a: AlertRow) => void change(a, { readAt: a.readAt ? null : new Date().toISOString() }, () => api.post(`/alerts/${a.id}/${a.readAt ? 'unread' : 'read'}`, { createdAt: a.createdAt }));
  const toggleImportant = (a: AlertRow) => void change(a, { important: !a.important }, () => api.patch(`/alerts/${a.id}/important`, { important: !a.important }));
  // Vale para a aba aberta, como na página de notificações: em Importantes, só as importantes.
  const markAllRead = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api.post('/alerts/read-all', tab === 'IMPORTANT' ? { important: true } : {});
      setChanged(new Map());
      toast.success('Notificações marcadas como lidas.');
      await refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  // Sem vínculo, a notificação só fica lida, no lugar, como pela bolinha.
  const openAlert = (a: AlertRow) => {
    if (!a.link) {
      if (!a.readAt) void change(a, { readAt: new Date().toISOString() }, () => api.post(`/alerts/${a.id}/read`, { createdAt: a.createdAt }));
      return;
    }
    if (!a.readAt) void api.post(`/alerts/${a.id}/read`, { createdAt: a.createdAt }).then(refresh).catch((error) => toast.error(errorMessage(error)));
    onClose();
    navigate(a.link);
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
                {groups.map((group, index) => (
                  <div key={`${group.day}-${index}`} data-slot="notifications-day">
                    {/* O rótulo fica preso no topo enquanto o grupo rola; para leitores de tela, ele nomeia a lista. */}
                    <div aria-hidden className="sticky top-0 z-[2] border-b border-border bg-background px-4 py-1.5 text-xs font-semibold text-muted-foreground">{ALERT_DAY_LABEL[group.day]}</div>
                    <ul className="m-0 list-none p-0" aria-label={DAY_LIST_LABEL[group.day]}>
                      {group.rows.map((a) => (
                        <NotificationItem
                          key={a.id}
                          alert={a}
                          onOpen={() => openAlert(a)}
                          onToggleRead={() => toggleRead(a)}
                          onToggleImportant={() => toggleImportant(a)}
                          onHearingSuggestion={(suggestion) => onHearingSuggestion(a, suggestion)}
                        />
                      ))}
                    </ul>
                  </div>
                ))}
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

/**
 * Uma notificação do painel. A linha inteira abre a notificação; à direita, a bolinha (azul enquanto não lida, só o
 * contorno ao passar o mouse depois de lida) troca entre lida e não lida, e o ponto de exclamação, vermelho nas
 * importantes e visível no hover nas demais, guarda em Importantes. A categoria fica no ícone e no texto para leitores
 * de tela; a data e a hora exatas, na dica da hora.
 */
function NotificationItem({ alert: a, onOpen, onToggleRead, onToggleImportant, onHearingSuggestion }: {
  alert: AlertRow;
  onOpen: () => void;
  onToggleRead: () => void;
  onToggleImportant: () => void;
  onHearingSuggestion: (suggestion: MovementHearingSuggestion) => void;
}) {
  const unread = !a.readAt;
  return (
    <li data-unread={unread || undefined} className="group/alert relative border-b border-border hover:bg-list-hover">
      <button
        type="button"
        className="flex min-h-16 w-full min-w-0 cursor-pointer items-start gap-3 bg-transparent py-3 pr-12 pl-4 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        onClick={onOpen}
      >
        <span aria-hidden className="inline-flex size-8 flex-none items-center justify-center rounded-full bg-muted text-muted-foreground group-data-[unread]/alert:bg-accent group-data-[unread]/alert:text-primary-text">
          <Icon name={ALERT_ICON[a.category] ?? ALERT_ICON.OTHER} size="sm" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-start gap-2">
            <span className="line-clamp-2 min-w-0 flex-1 text-sm [overflow-wrap:anywhere] text-foreground group-data-[unread]/alert:font-semibold">
              {unread && <span className="sr-only">Não lida: </span>}
              {formatAlertText(a.title)}
              <span className="sr-only"> · {ALERT_CATEGORY_LABEL[a.category]}</span>
            </span>
            <Tooltip content={dateTime(a.createdAt)}>
              <time tabIndex={-1} dateTime={a.createdAt} className="flex-none pt-0.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums">{alertTime(a.createdAt)}</time>
            </Tooltip>
          </span>
          <AlertContext alert={a} className="line-clamp-2 text-xs [overflow-wrap:anywhere] text-foreground" />
          {a.body && <span className="line-clamp-2 text-xs [overflow-wrap:anywhere] text-muted-foreground">{formatAlertText(a.body)}</span>}
        </span>
      </button>
      {!!a.matter && !!a.hearingSuggestions?.length && (
        <div className="-mt-2 pr-4 pb-3 pl-15">
          <HearingSuggestions alert={a} onSelect={onHearingSuggestion} />
        </div>
      )}
      <IconButton label={unread ? 'Marcar como lida' : 'Marcar como não lida'} variant="ghost" size="icon-xs" className="absolute top-2 right-3 size-7" onClick={onToggleRead}>
        <span aria-hidden className={cn('size-2 rounded-full', unread ? 'bg-primary-action' : ['border-[1.5px] border-muted-foreground', ON_HOVER])} />
      </IconButton>
      <IconButton label={a.important ? 'Remover dos importantes' : 'Marcar como importante'} variant="ghost" size="icon-xs" className={cn('absolute top-9 right-3 size-7', !a.important && ON_HOVER)} onClick={onToggleImportant}>
        <Icon name="priority_high" className={a.important ? 'text-destructive' : 'text-muted-foreground'} />
      </IconButton>
    </li>
  );
}
