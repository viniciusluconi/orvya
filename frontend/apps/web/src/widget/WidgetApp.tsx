import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { mergeMessages, WidgetApi, WidgetError, type PublicInbox, type Visitor, type WidgetConversation, type WidgetMessage } from './api';
import { FormattedText } from './format';
import { CaptainMark, WIcon } from './icons';
import { bridge, type ParentEvent } from './bridge';
import { EmojiButton, Reactions } from './emoji';

/**
 * Página do widget das caixas de website (como o app `widget` do Chatwoot), aberta no iframe que o SDK cria nos sites
 * (ou direto numa WebView dos apps). Boas-vindas, formulário inicial, mensagens com a marcação do WhatsApp, arquivos,
 * botões (a nota do atendimento), "digitando…", encerrar e transcrição. Tempo real pelo relay (SSE); sem ele, consulta.
 */
export function WidgetApp({ websiteToken, initialToken }: { websiteToken: string; initialToken: string | null }) {
  const storageKey = `orvya_widget_${websiteToken}`;
  const api = useMemo(() => new WidgetApi(websiteToken, initialToken || safeStorage.get(storageKey)), [websiteToken, initialToken, storageKey]);
  const [inbox, setInbox] = useState<PublicInbox | null>(null);
  const [visitor, setVisitor] = useState<Visitor | null>(null);
  const [conversation, setConversation] = useState<WidgetConversation | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(bridge.standalone);
  const [mobile, setMobile] = useState(bridge.standalone);
  const [streamOk, setStreamOk] = useState(false);
  const [menu, setMenu] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const page = useRef<string | null>(null);
  const locale = useRef<string | null>(null);
  const user = useRef<Record<string, unknown> | null>(null);
  const attributes = useRef<Record<string, unknown> | null>(null);
  const known = useRef<Set<string>>(new Set());

  const lastSeq = conversation?.messages.length ? conversation.messages[conversation.messages.length - 1].seq : '0';
  const lastSeqRef = useRef(lastSeq);
  lastSeqRef.current = lastSeq;

  const applyVisitor = useCallback((v: Visitor | null | undefined) => {
    if (!v) return;
    setVisitor(v);
    if (v.token !== api.token) {
      api.token = v.token;
      safeStorage.set(storageKey, v.token);
      bridge.post('visitor', { token: v.token });
    }
  }, [api, storageKey]);

  const applyConversation = useCallback((c: WidgetConversation | null | undefined, replace = false) => {
    if (c === undefined) return;
    setConversation((prev) => {
      if (!c) return null;
      const messages = replace || !prev ? c.messages : mergeMessages(prev.messages, c.messages);
      return { ...c, messages };
    });
  }, []);

  // Avisa o site das respostas novas (o ponto no botão e o evento orvya:on-message).
  useEffect(() => {
    for (const m of conversation?.messages ?? []) {
      if (known.current.has(m.id)) continue;
      const first = known.current.size === 0;
      known.current.add(m.id);
      if (!first && m.direction === 'OUT') bridge.post('message', { data: { id: m.id, text: m.text, author: m.author } });
    }
  }, [conversation?.messages]);

  const refresh = useCallback(async () => {
    if (!api.token) return;
    try {
      const r = await api.poll(lastSeqRef.current);
      applyConversation(r.conversation);
    } catch (e) {
      if (e instanceof WidgetError && (e.status === 404 || e.status === 503)) setFatal('O chat não está disponível no momento.');
    }
  }, [api, applyConversation]);

  // Mensagens já carregadas que mudaram (a reação da equipe): busca a última página de novo e junta.
  const reload = useCallback(async () => {
    if (!api.token) return;
    try {
      applyConversation((await api.poll('0')).conversation);
    } catch { /* a próxima consulta tenta de novo */ }
  }, [api, applyConversation]);

  const react = useCallback(async (id: string, emoji: string | null) => {
    try {
      const r = await api.react(id, emoji);
      setConversation((prev) => prev && { ...prev, messages: prev.messages.map((m) => (m.id === id ? { ...m, reactions: r.reactions } : m)) });
    } catch { /* a reação não muda */ }
  }, [api]);

  // Carga inicial.
  useEffect(() => {
    let alive = true;
    api.config().then((r) => {
      if (!alive) return;
      setInbox(r.inbox);
      if (r.visitor) applyVisitor(r.visitor);
      else if (api.token) {
        // Token velho (visitante apagado ou de outra caixa): começa de novo.
        api.token = null;
        safeStorage.remove(storageKey);
        bridge.post('visitor', { token: null });
      }
      applyConversation(r.conversation, true);
      bridge.post('loaded', { color: r.inbox.color, position: r.inbox.position, launcher: r.inbox.launcher, launcherTitle: r.inbox.launcherTitle });
    }).catch((e) => {
      if (alive) setFatal(e instanceof WidgetError && e.status === 404 ? 'Este chat não está disponível.' : e instanceof Error ? e.message : 'Este chat não está disponível.');
    });
    return () => { alive = false; };
  }, [api, applyConversation, applyVisitor, storageKey]);

  // Tempo real: o relay só avisa que algo mudou; a tela busca as novidades.
  const token = visitor?.token ?? null;
  useEffect(() => {
    const url = token ? api.streamUrl() : null;
    if (!url || typeof EventSource === 'undefined') return;
    const source = new EventSource(url);
    const changed = () => void refresh();
    let typingTimer: ReturnType<typeof setTimeout> | undefined;
    source.addEventListener('ready', () => setStreamOk(true));
    source.addEventListener('message.created', changed);
    source.addEventListener('conversation.updated', changed);
    source.addEventListener('message.updated', () => void reload());
    source.addEventListener('typing.on', () => {
      changed();
      clearTimeout(typingTimer);
      typingTimer = setTimeout(changed, 21_000);
    });
    source.onerror = () => { if (source.readyState === EventSource.CLOSED) setStreamOk(false); };
    return () => {
      clearTimeout(typingTimer);
      source.close();
      setStreamOk(false);
    };
  }, [api, token, refresh, reload]);

  // Sem o relay, consulta (mais vezes com a janela aberta); com ele, de vez em quando, por segurança.
  useEffect(() => {
    if (!token) return;
    const every = streamOk ? 60_000 : open ? 4_000 : 20_000;
    // Sem o relay, a consulta traz a última página inteira: as reações da equipe chegam junto.
    const timer = setInterval(() => void (streamOk ? refresh() : reload()), every);
    return () => clearInterval(timer);
  }, [token, streamOk, open, refresh, reload]);

  // Visto: com a janela aberta e a aba visível, as respostas chegaram ao visitante.
  const unseen = conversation?.messages.some((m) => m.direction === 'OUT' && m.status !== 'read') ?? false;
  useEffect(() => {
    if (!open || !unseen || !token || document.visibilityState !== 'visible') return;
    const t = setTimeout(() => void api.seen().catch(() => undefined), 800);
    return () => clearTimeout(t);
  }, [open, unseen, token, api, lastSeq]);

  const doSetUser = useCallback(async (payload: Record<string, unknown>) => {
    user.current = payload;
    try {
      const r = await api.setUser({ ...(payload as { identifier: string }), customAttributes: attributes.current });
      applyVisitor(r.visitor);
      applyConversation(r.conversation, true);
    } catch (e) {
      bridge.post('error', { data: { message: e instanceof Error ? e.message : 'setUser falhou.' } });
    }
  }, [api, applyConversation, applyVisitor]);

  // Mensagens do SDK (site) ou do app nativo.
  useEffect(() => bridge.listen((event: ParentEvent) => {
    switch (event.event) {
      case 'config-set':
        page.current = typeof event.page === 'string' ? event.page : page.current;
        locale.current = typeof event.locale === 'string' ? event.locale : locale.current;
        setMobile(Boolean(event.isMobile) || bridge.standalone);
        break;
      case 'change-url':
        page.current = typeof event.page === 'string' ? event.page : page.current;
        break;
      case 'set-locale':
        locale.current = typeof event.locale === 'string' ? event.locale : locale.current;
        break;
      case 'toggle-open':
        setOpen(Boolean(event.isOpen));
        if (event.isOpen) void refresh();
        break;
      case 'set-user': {
        const { event: _e, ...payload } = event;
        void doSetUser(payload);
        break;
      }
      case 'set-custom-attributes':
        attributes.current = (event.customAttributes as Record<string, unknown>) ?? null;
        if (user.current) void doSetUser(user.current);
        break;
    }
  }), [doSetUser, refresh]);

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível concluir. Tente de novo.');
      throw e;
    }
  };

  const sendText = (text: string, contact?: Record<string, string | null>) => run(async () => {
    const r = await api.send({ text, page: page.current, locale: locale.current, contact: contact ?? null });
    applyVisitor(r.visitor);
    applyConversation(r.conversation, true);
  });
  const reply = (replyId: string) => run(async () => {
    const r = await api.send({ replyId, page: page.current, locale: locale.current });
    applyVisitor(r.visitor);
    applyConversation(r.conversation, true);
  });
  const upload = (file: File) => run(async () => {
    if (inbox && file.size > inbox.maxUpload) throw new WidgetError(413, `O arquivo passa de ${Math.round(inbox.maxUpload / 1024 / 1024)} MB.`);
    const r = await api.upload(file);
    applyVisitor(r.visitor);
    applyConversation(r.conversation, true);
  });
  const end = () => run(async () => {
    setMenu(false);
    const r = await api.end();
    applyConversation(r.conversation, true);
  });
  const transcript = () => run(async () => {
    setMenu(false);
    await api.transcript();
    setNotice(`Enviamos a conversa para ${visitor?.email}.`);
  });

  if (fatal) return <Shell><p className="m-auto p-6 text-center text-sm text-muted-foreground">{fatal}</p></Shell>;
  if (!inbox) return <Shell><div className="m-auto size-6 animate-spin rounded-full border-2 border-muted border-t-foreground" aria-label="Carregando" /></Shell>;

  const messages = conversation?.messages ?? [];
  const started = messages.length > 0;
  const online = conversation?.online ?? inbox.online;
  const needsPreChat = inbox.preChat.enabled && !visitor?.email && !started && (['name', 'email', 'phone'] as const).some((f) => inbox.preChat[f] !== 'off');
  const light = isLight(inbox.color);
  const onBrand = light ? 'text-neutral-950' : 'text-white';
  const lastInteractive = [...messages].reverse().find((m) => m.direction === 'OUT');

  return (
    <Shell>
      <header className={`relative shrink-0 ${onBrand}`} style={{ backgroundColor: inbox.color }}>
        <div className="flex items-center gap-2 px-4 pt-3">
          <p className="m-0 flex-1 truncate text-sm font-semibold">{inbox.name}</p>
          {started && (inbox.endConversation || visitor?.email) && (
            <div className="relative">
              <button type="button" aria-label="Mais opções" aria-expanded={menu} onClick={() => setMenu((v) => !v)} className="flex size-8 items-center justify-center rounded-full hover:bg-black/10"><WIcon name="more" /></button>
              {/* O mesmo desenho do menu do app (DropdownMenu): painel com 4 px de respiro e opções arredondadas. */}
              {menu && (
                <div role="menu" className="absolute right-0 top-9 z-10 w-max min-w-40 max-w-[calc(100vw-2rem)] rounded-lg border border-border bg-popover p-1 text-sm text-popover-foreground shadow-md">
                  {inbox.endConversation && conversation?.status === 'open' && <button role="menuitem" type="button" onClick={() => void end().catch(() => undefined)} className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm leading-5 outline-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent">Encerrar conversa</button>}
                  {visitor?.email && <button role="menuitem" type="button" onClick={() => void transcript().catch(() => undefined)} className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm leading-5 outline-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent">Enviar a conversa por e-mail</button>}
                </div>
              )}
            </div>
          )}
          {mobile && bridge.canClose && <button type="button" aria-label="Fechar o chat" onClick={() => bridge.post('close')} className="flex size-8 items-center justify-center rounded-full hover:bg-black/10"><WIcon name="close" /></button>}
        </div>
        {started ? (
          <p className="m-0 flex items-center gap-1.5 px-4 pt-0.5 pb-3 text-xs opacity-90"><span className={`size-2 rounded-full ${online ? 'bg-success' : 'bg-neutral-400'}`} aria-hidden />{online ? inbox.replyTimeLabel : 'Fora do horário de atendimento'}</p>
        ) : (
          <div className="px-4 pt-4 pb-8">
            <h1 className="m-0 text-2xl font-semibold">{inbox.welcomeTitle}</h1>
            {inbox.welcomeTagline && <p className="m-0 mt-1.5 text-sm opacity-90">{inbox.welcomeTagline}</p>}
          </div>
        )}
      </header>
      {!started && (
        <div className="relative z-[1] mx-3 -mt-5 rounded-lg bg-card p-3 shadow-sm ring-1 ring-border">
          <p className="m-0 flex items-center gap-1.5 text-sm font-medium"><span className={`size-2 rounded-full ${online ? 'bg-success' : 'bg-neutral-400'}`} aria-hidden />{online ? 'Estamos online' : 'Estamos fora do horário'}</p>
          <p className="m-0 mt-0.5 text-xs text-muted-foreground">{online ? inbox.replyTimeLabel : inbox.awayMessage ?? 'Deixe a sua mensagem que respondemos assim que voltarmos.'}</p>
        </div>
      )}
      <Messages api={api} messages={messages} greeting={!started ? inbox.greeting : null} typing={!!conversation?.typing} lastInteractive={lastInteractive?.interactive ? lastInteractive.id : null} onReply={(id) => void reply(id).catch(() => undefined)} resolved={conversation?.status === 'resolved'} color={inbox.color} onBrand={onBrand}  onReact={(id, emoji) => void react(id, emoji)} />
      {notice && <p role="status" className="m-0 mx-3 mb-2 rounded-md bg-muted px-3 py-2 text-xs">{notice}</p>}
      {error && <p role="alert" className="m-0 mx-3 mb-2 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}
      {needsPreChat ? (
        <PreChat inbox={inbox} onSubmit={(text, contact) => sendText(text, contact)} color={inbox.color} onBrand={onBrand} />
      ) : (
        <Composer inbox={inbox} onSend={sendText} onUpload={upload} onTyping={(on) => { if (token) void api.typing(on).catch(() => undefined); }} color={inbox.color} onBrand={onBrand} />
      )}
      {/* Sem o "Atendimento com Orvya" (05/12/2026): o rodapé fica só com o aviso do Amicus, quando ele responde. */}
      {inbox.captain && (
        <footer className="shrink-0 pb-2 text-center text-[11px] text-muted-foreground">
          <span className="block px-4 pb-1">Algumas respostas podem ser geradas pelo Amicus, a IA do Orvya, e revisadas pela equipe.</span>
        </footer>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground antialiased">{children}</div>;
}

function Messages({ api, messages, greeting, typing, lastInteractive, onReply, onReact, resolved, color, onBrand }: {
  api: WidgetApi; messages: WidgetMessage[]; greeting: string | null; typing: boolean; lastInteractive: string | null; onReply: (id: string) => void; onReact: (id: string, emoji: string | null) => void; resolved: boolean; color: string; onBrand: string;
}) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }); }, [messages.length, typing]);
  return (
    <div className="flex-1 space-y-2 overflow-y-auto px-3 py-3" aria-live="polite">
      {greeting && <Bubble mine={false} color={color} onBrand={onBrand}><FormattedText text={greeting} /></Bubble>}
      {messages.map((m, i) => {
        const mine = m.direction === 'IN';
        const prev = messages[i - 1];
        const showName = !mine && m.senderName && (prev?.direction !== 'OUT' || prev?.senderName !== m.senderName);
        return (
          <div key={m.id} className={`group/msg flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
            {showName && <span className="mb-0.5 px-1 text-[11px] text-muted-foreground">{m.author === 'AI' ? <><CaptainMark size={11} /> Amicus</> : m.senderName}</span>}
            {(m.text || m.file) && (
              <Bubble mine={mine} color={color} onBrand={onBrand}>
                {m.file && <FileView api={api} id={m.id} file={m.file} />}
                {m.text && <span className={m.file ? 'mt-1.5 block' : undefined}><FormattedText text={m.text} /></span>}
              </Bubble>
            )}
            {(m.text || m.file) && <Reactions reactions={m.reactions ?? null} mine={mine} onReact={(emoji) => onReact(m.id, emoji)} />}
            {m.interactive && (
              <div className="mt-1.5 flex max-w-[85%] flex-wrap gap-1.5">
                {(m.interactive.buttons ?? m.interactive.rows ?? []).map((b) => (
                  <button key={b.id} type="button" disabled={lastInteractive !== m.id} onClick={() => onReply(b.id)} className="rounded-full border px-3 py-1.5 text-sm font-medium disabled:opacity-50" style={{ borderColor: color, color: 'inherit' }}>{b.title}</button>
                ))}
              </div>
            )}
            <span className="mt-0.5 px-1 text-[10px] text-muted-foreground">{time(m.at)}{mine && m.status === 'read' ? ' · Visto' : ''}</span>
          </div>
        );
      })}
      {typing && <div className="flex items-center gap-1 px-1 text-xs text-muted-foreground" aria-label="A equipe está digitando"><Dots /> digitando…</div>}
      {resolved && <p className="m-0 py-2 text-center text-xs text-muted-foreground">Conversa encerrada. Escreva para começar de novo.</p>}
      <div ref={end} />
    </div>
  );
}

function Bubble({ mine, color, onBrand, children }: { mine: boolean; color: string; onBrand: string; children: React.ReactNode }) {
  return (
    <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-relaxed [overflow-wrap:anywhere] ${mine ? `rounded-br-sm ${onBrand}` : 'rounded-bl-sm bg-muted'}`} style={mine ? { backgroundColor: color } : undefined}>
      {children}
    </div>
  );
}

function FileView({ api, id, file }: { api: WidgetApi; id: string; file: NonNullable<WidgetMessage['file']> }) {
  const [url, setUrl] = useState<string | null>(null);
  const image = file.type === 'image' || (file.mime ?? '').startsWith('image/');
  useEffect(() => {
    if (!image) return;
    let revoked = false;
    let created: string | null = null;
    api.file(id).then((b) => {
      if (revoked) return;
      created = URL.createObjectURL(b);
      setUrl(created);
    }).catch(() => undefined);
    return () => {
      revoked = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [api, id, image]);
  const download = async () => {
    const b = await api.file(id);
    const href = URL.createObjectURL(b);
    const a = document.createElement('a');
    a.href = href;
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 30_000);
  };
  if (image) return url ? <img src={url} alt={file.name} className="max-h-60 rounded-lg" /> : <span className="block h-32 w-48 animate-pulse rounded-lg bg-black/10" />;
  return (
    <button type="button" onClick={() => void download().catch(() => undefined)} className="flex items-center gap-2 text-left underline-offset-2 hover:underline">
      <WIcon name="file" /> <span className="truncate">{file.name}</span>{file.size ? <span className="shrink-0 text-xs opacity-70">{size(file.size)}</span> : null}
    </button>
  );
}

function Composer({ inbox, onSend, onUpload, onTyping, color, onBrand }: {
  inbox: PublicInbox; onSend: (text: string) => Promise<void>; onUpload: (file: File) => Promise<void>; onTyping: (on: boolean) => void; color: string; onBrand: string;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const typingAt = useRef(0);
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    try {
      await onSend(body);
      setText('');
      typingAt.current = 0;
      onTyping(false);
    } catch {
      // A mensagem fica na caixa para tentar de novo.
    } finally {
      setBusy(false);
    }
  };
  const keyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  };
  const change = (value: string) => {
    setText(value);
    const now = Date.now();
    if (value && now - typingAt.current > 5_000) {
      typingAt.current = now;
      onTyping(true);
    }
  };
  // Composer em pílula, com 42 px de altura (05/12/2026; antes, 50 px e cantos de 12 px): o raio acompanha o botão redondo de enviar.
  return (
    <form onSubmit={(e) => void submit(e)} className="mx-3 mb-2 flex shrink-0 items-end gap-1 rounded-[22px] border border-border bg-card p-1 focus-within:ring-2 focus-within:ring-ring/40">
      <label htmlFor="widget-text" className="sr-only">Mensagem</label>
      <textarea ref={textRef} id="widget-text" rows={1} value={text} maxLength={inbox.maxText} onChange={(e) => change(e.target.value)} onKeyDown={keyDown} onBlur={() => { if (typingAt.current) { typingAt.current = 0; onTyping(false); } }} placeholder="Escreva sua mensagem…" className="max-h-32 min-h-8 flex-1 resize-none bg-transparent px-3 py-1.5 text-sm outline-none [field-sizing:content]" />
      <EmojiButton disabled={busy} onPick={(emoji) => {
        const el = textRef.current;
        const at = el ? el.selectionStart ?? text.length : text.length;
        const end = el ? el.selectionEnd ?? at : at;
        change(text.slice(0, at) + emoji + text.slice(end));
        requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + emoji.length, at + emoji.length); });
      }} />
      {inbox.attachments && (
        <>
          <input ref={fileRef} type="file" className="hidden" aria-label="Anexar arquivo" onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setBusy(true);
            void onUpload(f).catch(() => undefined).finally(() => setBusy(false));
          }} />
          <button type="button" aria-label="Anexar arquivo" disabled={busy} onClick={() => fileRef.current?.click()} className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted disabled:opacity-50"><WIcon name="clip" /></button>
        </>
      )}
      <button type="submit" aria-label="Enviar" disabled={busy || !text.trim()} className={`flex size-8 shrink-0 items-center justify-center rounded-full disabled:opacity-40 ${onBrand}`} style={{ backgroundColor: color }}><WIcon name="send" /></button>
    </form>
  );
}

const FIELDS = [
  { key: 'name', label: 'Nome', type: 'text', autoComplete: 'name' },
  { key: 'email', label: 'E-mail', type: 'email', autoComplete: 'email' },
  { key: 'phone', label: 'Celular', type: 'tel', autoComplete: 'tel' },
] as const;

function PreChat({ inbox, onSubmit, color, onBrand }: { inbox: PublicInbox; onSubmit: (text: string, contact: Record<string, string | null>) => Promise<void>; color: string; onBrand: string }) {
  const [values, setValues] = useState<Record<string, string>>({ name: '', email: '', phone: '', text: '' });
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const contact = Object.fromEntries(FIELDS.filter((f) => inbox.preChat[f.key] !== 'off').map((f) => [f.key, values[f.key].trim() || null]));
      await onSubmit(values.text.trim(), contact);
    } catch {
      // O erro aparece acima do formulário.
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="mx-3 mb-2 flex shrink-0 flex-col gap-2 rounded-xl border border-border bg-card p-3">
      {inbox.preChat.message && <p className="m-0 text-sm">{inbox.preChat.message}</p>}
      {FIELDS.filter((f) => inbox.preChat[f.key] !== 'off').map((f) => (
        <label key={f.key} className="flex flex-col gap-1 text-xs font-medium">
          <span>{f.label}{inbox.preChat[f.key] === 'required' ? ' *' : ''}</span>
          <input type={f.type} autoComplete={f.autoComplete} required={inbox.preChat[f.key] === 'required'} maxLength={f.key === 'email' ? 200 : 80} value={values[f.key]} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} className="h-9 rounded-md border border-border bg-background px-2.5 text-sm font-normal outline-none focus:ring-2 focus:ring-ring/40" />
        </label>
      ))}
      <label className="flex flex-col gap-1 text-xs font-medium">
        <span>Mensagem *</span>
        <textarea required rows={3} maxLength={inbox.maxText} value={values.text} onChange={(e) => setValues((v) => ({ ...v, text: e.target.value }))} className="resize-none rounded-md border border-border bg-background px-2.5 py-2 text-sm font-normal outline-none focus:ring-2 focus:ring-ring/40" />
      </label>
      <button type="submit" disabled={busy} className={`h-10 rounded-md text-sm font-semibold disabled:opacity-50 ${onBrand}`} style={{ backgroundColor: color }}>Iniciar conversa</button>
    </form>
  );
}

function Dots() {
  return (
    <span className="inline-flex gap-0.5" aria-hidden>
      {[0, 1, 2].map((i) => <span key={i} className="size-1.5 animate-bounce rounded-full bg-muted-foreground" style={{ animationDelay: `${i * 150}ms` }} />)}
    </span>
  );
}

const time = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const size = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** Cor clara (o texto sobre ela fica escuro), como o isWidgetColorLighter do Chatwoot. */
export function isLight(color: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(color);
  if (!m) return false;
  const n = parseInt(m[1], 16);
  return (((n >> 16) & 255) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 186;
}

/** localStorage do iframe (particionado por site nos navegadores atuais); sem ele, só a memória. */
const safeStorage = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* sem armazenamento */ } },
  remove: (k: string) => { try { localStorage.removeItem(k); } catch { /* sem armazenamento */ } },
};
