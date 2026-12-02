import { Avatar, Badge, Button, Counter, Dropdown, EmptyState, Icon, IconButton, SearchBox, Spinner } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { cn } from '@orvya/ui/lib/utils';
import { outreachState } from './OutreachDrawer';
import { avatarName, listWhen, modeBadge, type SupportRow } from './types';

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
  onSearch: (q: string) => void;
  onMore: () => void;
  onOpen: (id: string) => void;
  onNew: () => void;
  onReplies: () => void;
  onWhatsApp?: () => void;
  onSettings: () => void;
  onOutreach?: () => void;
}

/**
 * Lista de conversas no formato do WhatsApp para computador: Nova conversa, respostas rápidas e ajustes no topo, busca
 * (nome, celular, e-mail, usuário ou escritório), e em cada linha a pessoa, a última mensagem, a hora, as não lidas,
 * quem atende e a nota do último atendimento. A conversa aberta fica destacada.
 */
export function ConversationList({ rows, more, loading, fetching, failure, q, openId, opening, me, canReply, ready, outreach, onSearch, onMore, onOpen, onNew, onReplies, onWhatsApp, onSettings, onOutreach }: ListProps) {
  const sending = outreachState(outreach);
  return (
    <>
      <div className="flex items-center gap-1 px-4 pt-3">
        <h2 className="m-0 flex-1 text-base">Conversas</h2>
        {canReply && <IconButton label="Nova conversa" title="Nova conversa" disabled={!ready} onClick={onNew}><Icon name="comment-plus" aria-hidden /></IconButton>}
        <Dropdown
          align="end"
          trigger={(props) => <IconButton label="Opções do atendimento" title="Opções do atendimento" {...props}><Icon name="cog" aria-hidden /></IconButton>}
          items={[
            { label: 'Configurar WhatsApp', icon: <Icon name="comment-alt" />, onClick: onWhatsApp, hidden: !onWhatsApp },
            { label: 'Ajustes do atendimento', icon: <Icon name="cog" />, onClick: onSettings },
            { label: 'Respostas rápidas', icon: <Icon name="bolt" />, onClick: onReplies },
            { label: <>Mensagens automáticas <Badge tone={sending.tone}>{sending.label}</Badge></>, icon: <Icon name="paper-plane" />, onClick: onOutreach, hidden: !outreach || !onOutreach },
          ]}
        />
      </div>
      <div className="px-4 pt-3 pb-2">
        <SearchBox value={q} onCommit={onSearch} inputLabel="Buscar conversas" placeholder="Nome, celular, e-mail ou escritório" />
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
                      <span className="truncate text-sm text-muted-foreground">{c.preview || c.phone || c.email || 'Sem mensagens'}</span>
                      {c.unread > 0
                        ? <Counter className="ml-auto" tone="success" value={c.unread} label={`${c.unread} não ${c.unread === 1 ? 'lida' : 'lidas'}`} />
                        : opening === c.id && <span className="ml-auto text-xs text-muted-foreground">Abrindo…</span>}
                    </span>
                    <span className="mt-1 flex items-center gap-1.5">
                      {c.channel === 'EMAIL' && <Badge>E-mail</Badge>}
                      {c.hasInbound && (c.closed ? <Badge>Encerrado</Badge> : <Badge tone={badge.tone}>{badge.label}</Badge>)}
                      {c.hasInbound && c.rating && <span className="inline-flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground"><Icon name="star" size="xs" className="text-priority-gold" aria-hidden />{c.rating}</span>}
                      {c.hasInbound && c.tenants[0] && <span className="truncate text-xs text-muted-foreground">{c.tenants[0]}{c.tenants.length > 1 ? ` +${c.tenants.length - 1}` : ''}</span>}
                    </span>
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
              title={q ? 'Nenhuma conversa encontrada' : 'Nenhuma conversa ainda'}
              description={q ? 'Confira o nome, o celular ou o e-mail.' : ready ? undefined : 'O canal do WhatsApp está desconectado.'}
            />
          )}
        </div>
      )}
    </>
  );
}
