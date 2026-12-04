import { Avatar, Badge, Button, Counter, Dropdown, EmptyState, Icon, IconButton, SearchBox, Spinner } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { cn } from '@orvya/ui/lib/utils';
import { outreachState } from './OutreachDrawer';
import { LabelChip, snoozeText } from './Organize';
import { avatarName, listWhen, modeBadge, type SupportCounts, type SupportFilter, type SupportInboxSummary, type SupportLabel, type SupportRow } from './types';

interface ListProps {
  rows: SupportRow[];
  more: boolean;
  loading: boolean;
  fetching: boolean;
  failure?: { error: unknown; retry: () => void };
  q: string;
  openId: string | null;
  opening: string | null;
  me: string;
  canReply: boolean;
  /** Canal pronto para enviar: sem ele, a Nova conversa fica desligada e o vazio explica o motivo. */
  ready: boolean;
  /** Mensagens automáticas (sem a fase 3 no servidor, o botão não aparece). */
  outreach?: { enabled: boolean; active: boolean };
  counts?: SupportCounts;
  /** Etiquetas da equipe, o filtro da lista e a etiqueta escolhida. */
  labels: SupportLabel[];
  filter: SupportFilter;
  label: string | null;
  onFilter: (filter: SupportFilter) => void;
  onLabel: (labelId: string | null) => void;
  onLabels: () => void;
  /** Caixas de entrada (WhatsApp e widgets), o filtro e a tela das caixas. */
  inboxes?: SupportInboxSummary[];
  inbox?: string | null;
  onInbox?: (inboxId: string | null) => void;
  onInboxes?: () => void;
  onSearch: (q: string) => void;
  onMore: () => void;
  onOpen: (id: string) => void;
  onNew: () => void;
  onReplies: () => void;
  onWhatsApp?: () => void;
  onSettings: () => void;
  onOutreach?: () => void;
  onReports?: () => void;
}

const FILTERS: { key: SupportFilter; label: string; count?: keyof SupportCounts }[] = [
  { key: 'all', label: 'Todas' },
  { key: 'waiting', label: 'Aguardando', count: 'waiting' },
  { key: 'mine', label: 'Minhas', count: 'mine' },
  { key: 'snoozed', label: 'Adiadas', count: 'snoozed' },
];
/** Ícone do canal da caixa: o do WhatsApp ou o globo do widget de site e app. */
export const channelIcon = (channel: 'WHATSAPP' | 'WEBSITE' | 'EMAIL') => (channel === 'WHATSAPP' ? 'whatsapp' : channel === 'EMAIL' ? 'envelope' : 'globe');
const FILTER_CHIP = 'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border border-solid border-(--sa-slate-6) bg-card px-2.5 text-[13px] text-muted-foreground transition-colors hover:bg-(--sa-alpha-2) hover:text-foreground aria-pressed:border-(--identity-primary-300) aria-pressed:bg-primary-soft aria-pressed:text-primary-soft-foreground';

/**
 * Lista de conversas no formato do WhatsApp para computador: Nova conversa, respostas rápidas e ajustes no topo, busca
 * (nome, celular, e-mail, usuário ou escritório), e em cada linha a pessoa, a última mensagem, a hora, as não lidas,
 * quem atende e a nota do último atendimento. A conversa aberta fica destacada.
 */
export function ConversationList({ rows, more, loading, fetching, failure, q, openId, opening, me, canReply, ready, outreach, counts, labels, filter, label, onFilter, onLabel, onLabels, inboxes = [], inbox = null, onInbox, onInboxes, onSearch, onMore, onOpen, onNew, onReplies, onWhatsApp, onSettings, onOutreach, onReports }: ListProps) {
  const sending = outreachState(outreach);
  return (
    <>
      <div className="flex items-center gap-1 px-4 pt-3">
        <h2 className="m-0 flex-1 text-base">Conversas</h2>
        {canReply && <IconButton label="Nova conversa" title="Nova conversa" disabled={!ready} onClick={onNew}><Icon name="comment-plus" aria-hidden /></IconButton>}
        {onReports && <IconButton label="Relatórios" title="Relatórios" onClick={onReports}><Icon name="chart-column" aria-hidden /></IconButton>}
        <Dropdown
          align="end"
          trigger={(props) => <IconButton label="Opções do atendimento" title="Opções do atendimento" {...props}><Icon name="cog" aria-hidden /></IconButton>}
          items={[
            { label: 'Caixas de entrada', icon: <Icon name="inbox" />, onClick: onInboxes, hidden: !onInboxes },
            { label: 'Configurar WhatsApp', icon: <Icon name="comment-alt" />, onClick: onWhatsApp, hidden: !onWhatsApp },
            { label: 'Ajustes do atendimento', icon: <Icon name="cog" />, onClick: onSettings },
            { label: 'Respostas rápidas', icon: <Icon name="bolt" />, onClick: onReplies },
            { label: 'Etiquetas', icon: <Icon name="tag" />, onClick: onLabels },
            { label: <>Mensagens automáticas <Badge tone={sending.tone}>{sending.label}</Badge></>, icon: <Icon name="paper-plane" />, onClick: onOutreach, hidden: !outreach || !onOutreach },
          ]}
        />
      </div>
      <div className="px-4 pt-3 pb-2">
        <SearchBox value={q} onCommit={onSearch} inputLabel="Buscar conversas" placeholder="Nome, celular, e-mail ou escritório" />
      </div>
      {/* Filtros do Chatwoot: todas, aguardando a equipe, minhas, adiadas e por etiqueta. */}
      <div role="group" aria-label="Filtros das conversas" className="flex flex-wrap gap-1.5 px-4 pb-2">
        {FILTERS.map((f) => {
          const n = f.count ? counts?.[f.count] : undefined;
          return (
            <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => onFilter(f.key)} className={FILTER_CHIP}>
              {f.key === 'snoozed' && <Icon name="clock" size="xs" aria-hidden />}{f.label}{!!n && <span className="text-[11px] tabular-nums opacity-75">{n}</span>}
            </button>
          );
        })}
        <Dropdown
          trigger={(props) => {
            const current = labels.find((l) => l.id === label);
            return (
              <button type="button" aria-pressed={!!current} {...props} className={FILTER_CHIP}>
                {current ? <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: current.color }} /> : <Icon name="tag" size="xs" aria-hidden />}
                {current ? current.name : 'Etiqueta'}
              </button>
            );
          }}
          items={[
            ...(label ? [{ label: 'Todas as etiquetas', icon: <Icon name="times" />, onClick: () => onLabel(null) }, { separator: true }] : []),
            ...labels.map((l) => ({
              label: <><span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: l.color }} /><span className="flex-1">{l.name}</span><span className="ml-4 text-xs text-muted-foreground tabular-nums">{l.count ?? 0}</span></>,
              onClick: () => onLabel(l.id),
            })),
            ...(labels.length ? [{ separator: true }] : []),
            { label: labels.length ? 'Gerenciar etiquetas…' : 'Criar etiquetas…', icon: <Icon name="cog" />, onClick: onLabels },
          ]}
        />
        {onInbox && inboxes.length > 1 && (
          <Dropdown
            trigger={(props) => {
              const current = inboxes.find((i) => i.id === inbox);
              return (
                <button type="button" aria-pressed={!!current} {...props} className={FILTER_CHIP}>
                  <Icon name={current ? channelIcon(current.channel) : 'inbox'} size="xs" aria-hidden />
                  {current ? current.name : 'Caixa'}
                </button>
              );
            }}
            items={[
              ...(inbox ? [{ label: 'Todas as caixas', icon: <Icon name="times" />, onClick: () => onInbox(null) }, { separator: true }] : []),
              ...inboxes.map((i) => ({
                label: <><span className="flex-1">{i.name}</span>{!i.enabled && <Badge>Desligada</Badge>}{!!i.openConversations && <span className="ml-4 text-xs text-muted-foreground tabular-nums">{i.openConversations}</span>}</>,
                icon: <Icon name={channelIcon(i.channel)} />,
                onClick: () => onInbox(i.id),
              })),
              ...(onInboxes ? [{ separator: true }, { label: 'Gerenciar caixas…', icon: <Icon name="cog" />, onClick: onInboxes }] : []),
            ]}
          />
        )}
      </div>
      {loading ? <Spinner label="Carregando as conversas…" /> : rows.length > 0 && (
        <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0 px-2 pb-2" aria-label="Conversas" aria-busy={fetching}>
          {rows.map((c) => {
            const badge = modeBadge(c, me);
            const current = openId === c.id;
            return (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => onOpen(c.id)}
                  aria-current={current ? 'true' : undefined}
                  className={cn('flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left', current ? 'bg-muted' : 'hover:bg-muted/60')}
                >
                  <Avatar name={avatarName(c.title)} decorative />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className="truncate font-medium">{c.title}</span>
                      <span className={cn('ml-auto shrink-0 text-xs', c.unread > 0 ? 'font-medium text-success-soft-foreground' : 'text-muted-foreground')}>{listWhen(c.lastMessageAt)}</span>
                    </span>
                    <span className="mt-0.5 flex items-center gap-2">
                      {c.direction === 'OUT' && <Icon name="check-double" size="xs" className="shrink-0 text-muted-foreground" aria-label="Enviada" />}
                      {c.contactTyping
                        ? <span className="truncate text-sm text-success-soft-foreground">digitando…</span>
                        : <span className="truncate text-sm text-muted-foreground">{c.preview || c.phone || c.email || 'Sem mensagens'}</span>}
                      {c.unread > 0
                        ? <Counter className="ml-auto" tone="success" value={c.unread} label={`${c.unread} não ${c.unread === 1 ? 'lida' : 'lidas'}`} />
                        : opening === c.id && <span className="ml-auto text-xs text-muted-foreground">Abrindo…</span>}
                    </span>
                    <span className="mt-1 flex items-center gap-1.5">
                      {c.channel === 'EMAIL' && <Badge>E-mail</Badge>}
                      {c.inbox && inboxes.length > 1 && (
                        <span className="inline-flex max-w-[45%] shrink-0 items-center gap-1 truncate text-xs text-muted-foreground" title={`Caixa: ${c.inbox.name}`}>
                          <Icon name={channelIcon(c.inbox.channel)} size="xs" aria-hidden /><span className="truncate">{c.inbox.name}</span>
                        </span>
                      )}
                      {c.hasInbound && (c.closed ? <Badge>Encerrado</Badge> : <Badge tone={badge.tone}>{badge.label}</Badge>)}
                      {c.hasInbound && c.rating && <span className="inline-flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground"><Icon name="star" size="xs" className="text-priority-gold" aria-hidden />{c.rating}</span>}
                      {c.hasInbound && c.tenants[0] && <span className="truncate text-xs text-muted-foreground">{c.tenants[0]}{c.tenants.length > 1 ? ` +${c.tenants.length - 1}` : ''}</span>}
                    </span>
                    {((c.labels?.length ?? 0) > 0 || c.snoozedUntil) && (
                      <span className="mt-1 flex flex-wrap items-center gap-1">
                        {c.snoozedUntil && <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-md border border-border bg-card px-1.5 text-xs text-muted-foreground"><Icon name="clock" size="xs" aria-hidden />até {snoozeText(c.snoozedUntil)}</span>}
                        {c.labels?.map((l) => <LabelChip key={l.id} label={l} />)}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
          {more && <li className="p-3 text-center"><Button size="sm" variant="ghost" loading={fetching} onClick={onMore}>Mostrar mais</Button></li>}
        </ul>
      )}
      {!loading && !rows.length && (
        <div className="min-h-0 flex-1 overflow-y-auto px-4">
          {failure ? (
            <ErrorCard title="Não foi possível carregar as conversas." error={failure.error} onRetry={failure.retry} />
          ) : (
            <EmptyState
              compact
              illustration={q ? 'search' : 'consultations'}
              title={q || filter !== 'all' || label || inbox ? 'Nenhuma conversa encontrada' : 'Nenhuma conversa ainda'}
              description={q ? 'Confira o nome, o celular ou o e-mail.' : ready ? undefined : 'O canal do WhatsApp está desconectado.'}
            />
          )}
        </div>
      )}
    </>
  );
}
