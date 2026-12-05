import { useEffect, useLayoutEffect, useRef, useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import { Avatar, Badge, Banner, Button, Dropdown, Field, FormModal, Icon, IconButton, RowMenu, TextInput, type IconName } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { dateTime } from '@/lib/format';
import { officePath, userPath } from '../../paths';
import { useSaPerms } from '../../ui';
import { CaptainConversationButton } from './CaptainCopilot';
import { Composer, type ComposerHandle } from './Composer';
import { MessageButtons, TEMPLATE_MEDIA } from './MessageButtons';
import { MessageMedia } from './MessageMedia';
import { avatarName, chatDay, chatTime, firstName, modeBadge, sameDay, type OutItem, type QuickReply, type SupportItem, type SupportLabel, type SupportTeamMember, type SupportThread } from './types';
import { ComposerModeToggle, ConversationLabels, NoteBubble, NoteComposer, SnoozeButton, SnoozedBanner } from './Organize';
import { WaText } from './wa';

export type ThreadBusy = 'send' | 'media' | 'contact' | 'take' | 'release' | 'close' | 'labels' | 'note' | 'snooze' | null;

interface ThreadProps {
  thread: SupportThread;
  me: string;
  busy: ThreadBusy;
  loadingOlder: boolean;
  replies: QuickReply[];
  /** Etiquetas da equipe e quem pode ser @mencionado nas notas. */
  labels: SupportLabel[];
  team: SupportTeamMember[];
  onLabels: (labelIds: string[]) => Promise<boolean>;
  onNote: (text: string) => Promise<boolean>;
  /** Adia até a hora (ISO) ou reativa (null). */
  onSnooze: (until: string | null) => void;
  onManageLabels: () => void;
  onBack: () => void;
  onOlder: () => void;
  onSend: (text: string) => Promise<boolean>;
  onMedia: (file: File, caption: string) => Promise<string | null>;
  onContact: (name: string) => Promise<boolean>;
  onTemplate: () => void;
  onReplies: () => void;
  onTyping: () => void;
  /** Reação da equipe a uma mensagem (um emoji; o mesmo de novo, ou nulo, tira). */
  onReact: (id: string, emoji: string | null) => Promise<void>;
  onTake: () => void;
  onRelease: () => void;
  onCloseService: () => void;
  onDeleteContact: () => void;
}

const STATUS_ICON: Record<NonNullable<OutItem['status']>, IconName> = { queued: 'clock', accepted: 'check', sent: 'check', delivered: 'check-double', read: 'check-double', failed: 'exclamation-circle' };
// AI: mensagens antigas do assistente de IA, removido em 12/2026.
const AUTHOR_ICON: Record<OutItem['author'], IconName> = { TEAM: 'user-headset', AI: 'sparkles', SYSTEM: 'bolt' };

/**
 * Conversa aberta: quem é (contato, cadastro e escritórios), o canal, quem atende (Assumir, Devolver e Encerrar), as
 * mensagens com os arquivos e a situação de cada envio, e a resposta da equipe: texto, emoji e arquivo só com a janela
 * de 24 h do WhatsApp aberta; fora dela, e para começar a conversa, um modelo aprovado. Arquivo arrastado para a
 * conversa vai para a caixa de mensagem.
 */
export function ConversationThread(props: ThreadProps) {
  const { thread, me, busy, loadingOlder, replies } = props;
  const c = thread.conversation;
  const perms = useSaPerms();
  const canReply = perms.canSupportReply;
  // Copilot do Amicus: a área Clientes e escrita (as rotas do Amicus no Super Admin).
  const captain = perms.canClients && perms.canWrite;
  const badge = modeBadge(c, me);
  const files = Object.values(c.capabilities.media).some(Boolean);
  const items = thread.items;
  const scroller = useRef<HTMLDivElement>(null);
  const composer = useRef<ComposerHandle>(null);
  const [dragging, setDragging] = useState(false);
  const [editing, setEditing] = useState(false);
  const [contactName, setContactName] = useState('');
  // Modo do editor: resposta à pessoa ou nota interna (só a equipe vê). Volta para a resposta ao trocar de conversa.
  const [noteMode, setNoteMode] = useState(false);
  useEffect(() => setNoteMode(false), [c.id]);

  // Rola para o fim quando chega mensagem nova (se já estava perto do fim) e ao abrir outra conversa.
  const lastKey = items.at(-1)?.key;
  const opened = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (opened.current !== c.id || near) {
      el.scrollTop = el.scrollHeight;
      atEnd.current = true;
    }
    opened.current = c.id;
  }, [c.id, lastKey]);
  // Mensagens anteriores entram no topo sem mudar o que está na tela.
  // Lendo o fim da conversa, a tela acompanha o que cresce depois (foto que terminou de carregar, prévia do link).
  const content = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useEffect(() => {
    const box = content.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const el = scroller.current;
      if (el && atEnd.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const anchor = useRef(0);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (loadingOlder) anchor.current = el.scrollHeight - el.scrollTop;
    else if (anchor.current) {
      el.scrollTop = el.scrollHeight - anchor.current;
      anchor.current = 0;
    }
  }, [loadingOlder, items.length]);

  const blocked = c.replyBlocked;
  const canDrop = canReply && !blocked && files;
  const onDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file && canDrop) composer.current?.attach(file);
  };

  const editContact = () => {
    setContactName(c.contact?.saved ?? (c.title.startsWith('+') || c.title.includes('@') ? (c.contact?.profileName ?? '') : c.title));
    setEditing(true);
  };
  useEffect(() => setEditing(false), [c.id]);

  /** Começo de uma sequência do mesmo lado (nas enviadas, também do mesmo remetente): leva o "rabinho" e o nome. */
  const starts = (i: number) => {
    const it = items[i];
    const prev = items[i - 1];
    if (!prev || prev.kind !== it.kind || !sameDay(prev.at, it.at)) return true;
    return it.kind === 'out' && prev.kind === 'out' && prev.label !== it.label;
  };
  // Janela de atendimento só no canal que tem (o WhatsApp).
  const windowText = c.capabilities.windowHours === null
    ? null
    : !c.hasInbound
      ? 'A pessoa ainda não escreveu: a conversa começa com um modelo aprovado.'
      : c.windowEndsAt
        ? (c.windowOpen ? `Janela de 24 h aberta até ${dateTime(c.windowEndsAt)}` : `Janela de 24 h fechada desde ${dateTime(c.windowEndsAt)}`)
        : null;
  const contactLine = c.contact?.phone ?? (c.channel === 'EMAIL' || c.channel === 'WEBSITE' ? c.contact?.email ?? c.email ?? (c.channel === 'WEBSITE' ? 'Visitante sem e-mail' : 'Sem e-mail') : c.username ? `@${c.username}` : 'Sem número');
  const widget = c.channel === 'WEBSITE' ? c.widget : null;
  const attributes = widget ? Object.entries(widget.customAttributes ?? {}) : [];
  const menu = [
    { label: c.contact?.saved ? 'Editar contato' : 'Salvar contato', onClick: editContact, hidden: !canReply },
    { label: 'Encerrar atendimento', onClick: props.onCloseService, hidden: !canReply || c.closed || !c.hasInbound },
    { label: 'Excluir os dados do contato', onClick: props.onDeleteContact, hidden: !perms.canWrite || !c.contact, danger: true },
  ];

  return (
    <section
      aria-label="Conversa"
      className="relative flex min-h-0 min-w-0 flex-col"
      onDragOver={(e) => { e.preventDefault(); setDragging(canDrop && e.dataTransfer.types.includes('Files')); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={onDrop}
    >
      {dragging && <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center border-2 border-dashed border-primary bg-background/80 text-base">Solte o arquivo para enviar</div>}
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3">
        <IconButton label="Voltar para as conversas" className="lg:hidden" onClick={props.onBack}><Icon name="arrow-left" aria-hidden /></IconButton>
        <Avatar name={avatarName(c.title)} />
        <div className="min-w-36 flex-1">
          <p className="m-0 flex items-center gap-1">
            <span className="truncate font-normal" title={c.title}>{c.title}</span>
            {canReply && <IconButton label={c.contact?.saved ? 'Editar contato' : 'Salvar contato'} onClick={editContact}><Icon name={c.contact?.saved ? 'pen-to-square' : 'user-plus'} aria-hidden /></IconButton>}
          </p>
          <p className="m-0 truncate text-xs text-muted-foreground">
            {contactLine}
            {c.contact?.profileName && <> · ~{c.contact.profileName}</>}
            {c.contact?.phone && c.username && <> · @{c.username}</>}
          </p>
        </div>
        {c.rating && <span className="inline-flex items-center gap-0.5 text-sm" title="Nota do último atendimento"><Icon name="star" size="xs" className="text-priority-gold" aria-hidden />{c.rating}</span>}
        {c.closed && c.hasInbound ? <Badge>Atendimento encerrado</Badge> : <Badge tone={badge.tone}>{badge.label}</Badge>}
        {canReply && c.hasInbound && !c.snoozedUntil && <SnoozeButton busy={busy === 'snooze'} onSnooze={props.onSnooze} />}
        {canReply && (c.mode === 'AI'
          ? <Button size="sm" loading={busy === 'take'} onClick={props.onTake}>Assumir conversa</Button>
          : <Button size="sm" variant="outline" loading={busy === 'release'} onClick={props.onRelease}>Devolver</Button>)}
        {captain && <CaptainConversationButton conversationId={c.id} canReply={canReply && !blocked && !noteMode} onSuggestion={(t) => composer.current?.fill(t)} />}
        <RowMenu items={menu} label={`Mais ações para ${c.title}`} />
      </header>

      <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-border px-4 py-2 text-xs text-muted-foreground">
        {c.channel === 'WEBSITE'
          ? <span className="inline-flex items-center gap-1"><Icon name="globe" size="xs" aria-hidden />{c.inbox?.name ?? 'Website'}</span>
          : <span className="inline-flex items-center gap-1"><Icon name="whatsapp" size="xs" aria-hidden />{c.inbox?.name ?? 'WhatsApp'}</span>}
        {widget?.page && <span className="inline-flex items-center gap-1" title="Página em que a conversa começou"><Icon name="link" size="xs" aria-hidden />{widget.page}</span>}
        {widget?.phone && <span className="inline-flex items-center gap-1" title="Celular informado no chat (identidade não confirmada)"><Icon name="phone" size="xs" aria-hidden />{widget.phone}</span>}
        {widget && (widget.verified
          ? <span className="inline-flex items-center gap-1 text-success-soft-foreground"><Icon name="shield-check" size="xs" aria-hidden />Identidade confirmada pelo site</span>
          : <span className="inline-flex items-center gap-1"><Icon name="shield" size="xs" aria-hidden />Identidade não confirmada</span>)}
        {attributes.length > 0 && <span className="inline-flex items-start gap-1"><Icon name="tag" size="xs" aria-hidden /><span>{attributes.map(([k, v]) => `${k}: ${v ?? '—'}`).join(' · ')}</span></span>}
        {c.user && (
          <span className="inline-flex items-start gap-1">
            <Icon name="user" size="xs" aria-hidden />
            <span>{c.user.link === 'WIDGET' ? 'Usuário' : 'Celular do cadastro de'} {perms.canClients ? <Link to={userPath(c.user.id)}>{c.user.name}</Link> : c.user.name} {c.user.link === 'WIDGET' ? '(confirmado no app)' : '(identidade não confirmada)'}</span>
          </span>
        )}
        {c.user?.tenants.filter((t) => !t.portal).map((t) => (
          <span key={t.id} className="inline-flex items-center gap-1">
            <Icon name="building" size="xs" aria-hidden />
            {perms.canClients ? <Link to={officePath(t.id)}>{t.name}</Link> : t.name}
          </span>
        ))}
        {c.portal.length > 0 && <span className="inline-flex items-start gap-1"><Icon name="user" size="xs" aria-hidden /><span>Cliente do portal de {c.portal.join(', ')}: o atendimento sobre processos é com o escritório</span></span>}
        {windowText && <span className="inline-flex items-start gap-1"><Icon name="clock" size="xs" aria-hidden /><span>{windowText}</span></span>}
      </div>

      <ConversationLabels all={props.labels} selected={c.labels ?? []} canEdit={canReply} busy={busy === 'labels'} onChange={(ids) => void props.onLabels(ids)} onManage={props.onManageLabels} />
      {c.snoozedUntil && <SnoozedBanner until={c.snoozedUntil} canEdit={canReply} onWake={() => props.onSnooze(null)} />}

      {c.mode === 'HUMAN' && !c.assignee && c.handoffReason && <Banner tone="warning" title="Aguardando a equipe" className="mx-4 mt-3">{c.handoffReason}</Banner>}

      <div
        ref={scroller}
        aria-live="polite"
        onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 160; }}
        className="min-h-0 flex-1 overflow-y-auto bg-chat-wallpaper px-3 pt-1 pb-3 sm:px-6"
      >
        <div ref={content}>
          {thread.hasMore && <div className="pt-2 text-center"><Button size="sm" variant="ghost" loading={loadingOlder} onClick={props.onOlder}>Mensagens anteriores</Button></div>}
          {!items.length && <p className="m-0 flex justify-center py-10"><span className="rounded-md bg-chat-incoming px-3 py-[5px] text-xs leading-4 text-muted-foreground shadow-sm">Nenhuma mensagem nesta conversa.</span></p>}
          {items.map((it, i) => <Item key={it.key} item={it} newDay={i === 0 || !sameDay(items[i - 1].at, it.at)} starts={starts(i)} onReact={canReply ? props.onReact : undefined} />)}
        </div>
      </div>

      <footer className="bg-chat-wallpaper px-3 pt-1 pb-3 sm:px-4">
        {canReply && <ComposerModeToggle note={noteMode} onChange={setNoteMode} />}
        {!canReply
          ? <p className="m-0 rounded-md bg-card px-4 py-3 text-sm text-muted-foreground shadow-sm">Somente leitura: o seu acesso não responde no Atendimento.</p>
          : noteMode
            ? <NoteComposer team={props.team} busy={busy === 'note'} onNote={props.onNote} />
          : !blocked
            ? <Composer ref={composer} conversationId={c.id} busy={busy === 'send' || busy === 'media' ? busy : null} replies={replies} media={c.capabilities.media} templates={c.capabilities.templates} maxText={c.capabilities.maxText} firstName={firstName(c.title)} captain={captain}
                onSend={props.onSend} onMedia={props.onMedia} onTemplate={props.onTemplate} onReplies={props.onReplies} onTyping={props.onTyping} />
            : (
              <div className="flex flex-wrap items-center gap-3 rounded-md bg-card px-4 py-3 shadow-sm">
                <Icon name="clock" size="md" className="text-muted-foreground" aria-hidden />
                <p className="m-0 min-w-48 flex-1 text-sm text-muted-foreground">{blocked}</p>
                {c.capabilities.templates && c.channelReady && <Button size="sm" onClick={props.onTemplate}>Enviar modelo</Button>}
              </div>
            )}
      </footer>

      <FormModal
        open={editing}
        onClose={() => setEditing(false)}
        title={c.contact?.saved ? 'Editar contato' : 'Salvar contato'}
        confirmLabel="Salvar"
        loading={busy === 'contact'}
        onConfirm={async () => { if (await props.onContact(contactName)) setEditing(false); }}
      >
        <Field label="Nome completo" htmlFor="support-contact-name" hint="Vazio volta para o nome do cadastro.">
          <TextInput id="support-contact-name" value={contactName} maxLength={120} autoComplete="off" onChange={(e) => setContactName(e.target.value)} />
        </Field>
        <p className="m-0 mt-3 text-sm text-muted-foreground">{c.contact?.phone ?? (c.channel === 'EMAIL' ? c.contact?.email ?? '' : c.username ? `@${c.username}` : '')}</p>
      </FormModal>
    </section>
  );
}

/** Mensagem, evento ou nota interna da linha do tempo, com o separador do dia. */
function Item({ item: it, newDay, starts, onReact }: { item: SupportItem; newDay: boolean; starts: boolean; onReact?: (id: string, emoji: string | null) => Promise<void> }) {
  const pill = 'rounded-md bg-chat-incoming px-3 py-[5px] text-xs leading-4 text-muted-foreground shadow-sm';
  return (
    <>
      {newDay && <div className="flex justify-center pt-3 pb-1"><span className={pill}>{chatDay(it.at)}</span></div>}
      {it.kind === 'note'
        ? <NoteBubble item={it} newDay={newDay} starts={starts} />
        : it.kind === 'event'
        ? <p className={cn('m-0 flex justify-center', newDay ? 'mt-1.5' : 'mt-3')}><span className={cn(pill, 'max-w-xl text-center')}>{it.text} · {chatTime(it.at)}</span></p>
        : (
          <div className={cn('flex', it.kind === 'out' ? 'justify-end' : 'justify-start', newDay ? 'mt-1.5' : starts ? 'mt-3' : 'mt-1')}>
            <div className={cn('relative max-w-[85%] rounded-md pt-1.5 pr-[7px] pb-2 pl-[9px] text-sm leading-[19px] shadow-sm md:max-w-[65%]', it.kind === 'out' ? 'bg-chat-outgoing' : 'bg-chat-incoming', starts && (it.kind === 'out' ? 'rounded-tr-none' : 'rounded-tl-none'))}>
              {starts && (
                <svg viewBox="0 0 8 13" aria-hidden className={cn('absolute top-0 h-[13px] w-2', it.kind === 'out' ? '-right-2 -scale-x-100 text-chat-outgoing' : '-left-2 text-chat-incoming')}>
                  <path fill="currentColor" d="M8 0H1.6C.4 0-.1 1.5.7 2.5L8 11.6V0Z" />
                </svg>
              )}
              {it.kind === 'out' && starts && (
                <p className="m-0 flex items-center gap-1 text-xs leading-[22px] font-medium text-muted-foreground">
                  <Icon name={AUTHOR_ICON[it.author]} size="xs" aria-hidden />{it.label}{it.template && <> · modelo {it.template}</>}
                </p>
              )}
              {it.kind === 'in' && (it.intent || it.unsupported || it.interactive?.title || (it.typeLabel && !it.media)) && (
                <p className="m-0 flex items-center gap-1 text-xs leading-[22px] font-medium text-muted-foreground">
                  {!it.intent && !it.unsupported && it.interactive?.title && <Icon name="undo" size="xs" aria-hidden />}
                  {it.intent ?? it.unsupported?.label ?? (it.interactive?.title ? 'Resposta pelo botão' : it.typeLabel)}
                </p>
              )}
              {it.kind === 'out' && it.interactive?.media && TEMPLATE_MEDIA[it.interactive.media] && <p className="m-0 mb-1 flex items-center gap-1.5 text-xs text-muted-foreground italic"><Icon name={it.interactive.media === 'location' ? 'map-marker-alt' : 'file-alt'} size="xs" aria-hidden />{TEMPLATE_MEDIA[it.interactive.media]}</p>}
              {it.media && <MessageMedia media={it.media} />}
              <div className="flow-root break-words text-foreground">
                {it.text
                  ? <span><WaText text={it.text} links /></span>
                  : !it.media && <span className="text-muted-foreground italic">{it.kind === 'out' ? (it.template ? `Modelo ${it.template}` : 'Sem texto') : it.unsupported ? it.unsupported.text : it.typeLabel ? `${it.typeLabel} sem visualização no Atendimento.` : 'Mensagem sem texto.'}</span>}
                <span className="float-right mt-2 -mb-1 ml-2.5 flex h-[15px] items-center gap-[3px] text-[11px] leading-[15px] whitespace-nowrap text-muted-foreground">
                  {chatTime(it.at)}
                  {it.kind === 'out' && it.status && (
                    <span title={it.error ? `${it.statusLabel}: ${it.error}` : (it.statusLabel ?? '')} className="inline-flex">
                      <Icon name={STATUS_ICON[it.status]} size="xs" aria-label={it.statusLabel ?? it.status} className={it.status === 'read' ? 'text-primary' : it.status === 'failed' ? 'text-destructive' : undefined} />
                    </span>
                  )}
                </span>
              </div>
              {it.kind === 'out' && it.interactive?.footer && <p className="m-0 mt-0.5 text-xs text-muted-foreground">{it.interactive.footer}</p>}
              {it.kind === 'out' && it.error && <p className={cn('m-0 mt-1 text-xs', it.status === 'failed' ? 'text-destructive' : 'text-warning-soft-foreground')}>{it.status === 'failed' ? `${it.statusLabel}: ` : ''}{it.error}</p>}
              {it.kind === 'out' && it.interactive && (it.interactive.type === 'list' || !!it.interactive.buttons?.length) && <MessageButtons interactive={it.interactive} />}
              <MessageReactions reactions={it.reactions ?? null} out={it.kind === 'out'} onReact={onReact && ((emoji) => onReact(it.id, emoji))} />
            </div>
          </div>
        )}
    </>
  );
}

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

/**
 * Reações da mensagem (05/12/2026): a do visitante do chat do site e a da equipe, e o botão para a equipe reagir.
 * Tocar na reação da equipe tira; o mesmo emoji no menu também.
 */
function MessageReactions({ reactions, out, onReact }: { reactions: { visitor?: string; team?: string } | null; out: boolean; onReact?: (emoji: string | null) => Promise<void> }) {
  if (!reactions && !onReact) return null;
  const chip = 'inline-flex h-6 items-center rounded-full border bg-background px-1.5 text-sm leading-none shadow-sm';
  return (
    <div className={cn('group/react mt-1 -mb-1 flex items-center gap-1', out ? 'justify-end' : 'justify-start')}>
      {reactions?.visitor && <span className={cn(chip, 'border-border')} title="Reação do contato" aria-label={`Reação do contato: ${reactions.visitor}`}>{reactions.visitor}</span>}
      {reactions?.team && (onReact
        ? <button type="button" className={cn(chip, 'border-primary/50')} title="Sua reação (tirar)" aria-label={`Reação da equipe: ${reactions.team}; tirar`} onClick={() => void onReact(null)}>{reactions.team}</button>
        : <span className={cn(chip, 'border-primary/50')} aria-label={`Reação da equipe: ${reactions.team}`}>{reactions.team}</span>)}
      {onReact && (
        <Dropdown align={out ? 'end' : 'start'} items={QUICK_REACTIONS.map((e) => ({ label: e, onClick: () => void onReact(e) }))}
          trigger={(p) => <IconButton label="Reagir" size="icon-xs" className="no-fill opacity-0 group-hover/react:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100" {...p}><Icon name="smile" aria-hidden /></IconButton>} />
      )}
    </div>
  );
}
