import { Avatar, Badge, Button, Counter, EmptyState, Icon, IconButton, SearchBox, Spinner } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { cn } from '@orvya/ui/lib/utils';
import { assistantState } from './AssistantDrawer';
import { outreachState } from './OutreachDrawer';
import { CHANNELS, avatarName, listWhen, modeBadge, type AssistantStatus, type SupportRow } from './types';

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
  /** Situação do assistente de IA (sem a fase 2 no servidor, o botão não aparece). */
  assistant?: AssistantStatus;
  /** Mensagens automáticas (sem a fase 3 no servidor, o botão não aparece). */
  outreach?: { enabled: boolean; active: boolean };
  onSearch: (q: string) => void;
  onMore: () => void;
  onOpen: (id: string) => void;
  onNew: () => void;
  onReplies: () => void;
  onSettings: () => void;
  onAssistant: () => void;
  onOutreach?: () => void;
}

/**
 * Lista de conversas no formato do WhatsApp para computador: Nova conversa, respostas rápidas e ajustes no topo, busca
 * (nome, celular, e-mail, usuário ou escritório), e em cada linha a pessoa, a última mensagem, a hora, as não lidas, o
 * canal (WhatsApp ou Site), quem atende e a nota do último atendimento. A conversa aberta fica destacada.
 */
export function ConversationList({ rows, more, loading, fetching, failure, q, openId, opening, me, canReply, ready, assistant, outreach, onSearch, onMore, onOpen, onNew, onReplies, onSettings, onAssistant, onOutreach }: ListProps) {
  const state = assistantState(assistant);
  const sending = outreachState(outreach);
  return (
    <>
      <div className="flex items-center gap-1 px-4 pt-3">
        <h2 className="m-0 flex-1 font-heading text-base font-normal">Conversas</h2>
        {canReply && <IconButton label="Nova conversa" title="Nova conversa" disabled={!ready} onClick={onNew}><Icon name="add_comment" aria-hidden /></IconButton>}
        <IconButton label="Respostas rápidas" title="Respostas rápidas" onClick={onReplies}><Icon name="bolt" aria-hidden /></IconButton>
        <IconButton label="Ajustes do atendimento" title="Ajustes do atendimento" onClick={onSettings}><Icon name="settings" aria-hidden /></IconButton>
      </div>
      {(assistant || outreach) && (
        <div className="flex flex-col gap-2 px-4 pt-2">
          {assistant && (
            <button type="button" onClick={onAssistant} className="flex w-full items-center gap-2 rounded-md border border-border dark:border-ink-neutral/10 px-3 py-2 text-left text-sm hover:bg-muted/60">
              <Icon name="auto_awesome" size="sm" className={state.tone === 'success' ? 'text-primary-text' : 'text-muted-foreground'} aria-hidden />
              <span className="min-w-0 flex-1 truncate">Assistente de IA</span>
              <Badge tone={state.tone}>{state.label}</Badge>
            </button>
          )}
          {outreach && onOutreach && (
            <button type="button" onClick={onOutreach} className="flex w-full items-center gap-2 rounded-md border border-border dark:border-ink-neutral/10 px-3 py-2 text-left text-sm hover:bg-muted/60">
              <Icon name="send" size="sm" className={sending.tone === 'success' ? 'text-primary-text' : 'text-muted-foreground'} aria-hidden />
              <span className="min-w-0 flex-1 truncate">Mensagens automáticas</span>
              <Badge tone={sending.tone}>{sending.label}</Badge>
            </button>
          )}
        </div>
      )}
      <div className="px-4 pt-3 pb-2">
        <SearchBox value={q} onCommit={onSearch} inputLabel="Buscar conversas" placeholder="Nome, celular, e-mail ou escritório" />
      </div>
      {loading ? <Spinner label="Carregando as conversas…" /> : rows.length > 0 && (
        <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0 px-2 pb-2" aria-label="Conversas" aria-busy={fetching}>
          {rows.map((c) => {
            // O assistente de IA só responde o chat do site com a IA ligada nos ajustes do chat.
            const badge = modeBadge(c, me, !!assistant?.active && c.assistant !== false);
            const current = openId === c.id;
            const channel = CHANNELS[c.channel] ?? CHANNELS.WHATSAPP;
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
                      <span className="truncate font-normal">{c.title}</span>
                      <span className={cn('ml-auto shrink-0 text-xs', c.unread > 0 ? 'font-semibold text-success-soft-foreground' : 'text-muted-foreground')}>{listWhen(c.lastMessageAt)}</span>
                    </span>
                    <span className="mt-0.5 flex items-center gap-2">
                      {c.direction === 'OUT' && <Icon name="done_all" size="xs" className="shrink-0 text-muted-foreground" aria-label="Enviada" />}
                      <span className="truncate text-sm text-muted-foreground">{c.preview || c.phone || c.email || 'Sem mensagens'}</span>
                      {c.unread > 0
                        ? <Counter className="ml-auto" tone="success" value={c.unread} label={`${c.unread} não ${c.unread === 1 ? 'lida' : 'lidas'}`} />
                        : opening === c.id && <span className="ml-auto text-xs text-muted-foreground">Abrindo…</span>}
                    </span>
                    <span className="mt-1 flex items-center gap-1.5">
                      <span className="inline-flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground"><Icon name={channel.icon} size="xs" aria-hidden />{channel.label}</span>
                      {c.hasInbound && (c.closed ? <Badge>Encerrado</Badge> : <Badge tone={badge.tone}>{badge.label}</Badge>)}
                      {c.hasInbound && c.rating && <span className="inline-flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground"><Icon name="star" filled size="xs" className="text-priority-gold" aria-hidden />{c.rating}</span>}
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
              description={q ? 'Confira o nome, o celular ou o e-mail.' : ready ? 'Quando alguém escrever para o WhatsApp do Orvya, a conversa aparece aqui.' : 'Conecte o WhatsApp em Integrações para receber e responder as mensagens.'}
            />
          )}
        </div>
      )}
    </>
  );
}
