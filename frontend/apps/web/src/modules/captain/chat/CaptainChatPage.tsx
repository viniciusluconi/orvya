import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link, NavLink, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Dropdown, EmptyState, Icon, IconButton, SearchBox, Skeleton, isAbortError, useConfirm, useToast } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ApiError, api, errorMessage } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import { AmicusAnimated, CaptainMark } from '@/widget/icons';
import { useCaptainFeature, useCaptainStatus } from '../api';
import type { CaptainChatPrefill } from '../CaptainChatButton';
import { CHAT_KEYS, MENTION_META, streamChat, useChat, useChatConfig, useChats, type ChatMessage, type ChatSkill, type ChatSummary, type MentionType, type SendBody } from './api';
import { Composer, skillIcon, type ComposerHandle, type ComposerSubmit } from './Composer';
import { attachmentBody } from './attachments';
import { AssistantMessage, UserMessage } from './MessageView';

/** Mensagens do Amicus montadas na tela (ainda chegando, ou interrompidas antes de o servidor mandar a versão gravada). */
const LOCAL_ASSISTANT = 'captain-local-';
/** Sugestões da conversa vazia, na ordem: as do dia a dia primeiro. */
const SUGGESTED = ['agenda', 'publicacoes', 'resumo', 'minuta', 'prazo', 'cliente'];
/** Habilidades que funcionam sem texto nem item: a sugestão já envia. */
const INSTANT = new Set(['agenda', 'publicacoes', 'financeiro']);

interface Thread {
  id: string | null;
  chat: ChatSummary | null;
  messages: ChatMessage[];
}

const DAY = 86_400_000;

/** Fixadas e depois por data da última mensagem (a lista do servidor já vem nessa ordem). */
function groupChats(chats: ChatSummary[]) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const groups: { label: string; chats: ChatSummary[] }[] = [];
  for (const chat of chats) {
    const at = new Date(chat.lastMessageAt ?? chat.createdAt ?? 0).getTime();
    const label = chat.pinned ? 'Fixadas' : at >= today ? 'Hoje' : at >= today - DAY ? 'Ontem' : at >= today - 7 * DAY ? 'Últimos 7 dias' : at >= today - 30 * DAY ? 'Últimos 30 dias' : 'Mais antigas';
    const group = groups.find((g) => g.label === label);
    if (group) group.chats.push(chat);
    else groups.push({ label, chats: [chat] });
  }
  return groups;
}

/**
 * Chat do Amicus (o "Perguntar ao Amicus" do cabeçalho): página inteira com as conversas da pessoa à esquerda, como
 * nos chats de IA. O Amicus consulta o escritório com as permissões de quem pergunta (processos, contatos, atividades,
 * documentos, publicações e financeiro), calcula prazos no servidor e propõe o que criar — prazo, tarefa, audiência,
 * evento ou minuta —, sempre para a pessoa conferir e salvar. "@" cita um item do Orvya e "/" escolhe uma habilidade.
 */
export default function CaptainChatPage() {
  const { chatId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const prefill = (location.state as { captain?: CaptainChatPrefill } | null)?.captain;
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const me = useMe();
  const perms = usePerms();
  const status = useCaptainStatus();
  const feature = useCaptainFeature('copilot');
  const config = useChatConfig();
  const detail = useChat(chatId);
  const composer = useRef<ComposerHandle>(null);

  const threadRef = useRef<Thread>({ id: chatId ?? null, chat: null, messages: [] });
  const [thread, setThreadState] = useState<Thread>(threadRef.current);
  const setThread = useCallback((next: (t: Thread) => Thread) => {
    threadRef.current = next(threadRef.current);
    setThreadState(threadRef.current);
  }, []);

  const [busy, setBusy] = useState(false);
  const [announce, setAnnounce] = useState('');
  const [restoreValue, setRestoreValue] = useState<ComposerSubmit | null>(null);
  const stream = useRef<AbortController | null>(null);
  const streamingId = useRef('');
  const pendingText = useRef('');
  const frame = useRef(0);
  const toolIndex = useRef(new Map<number, number>());
  const syncTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [search, setSearch] = useState('');
  // Busca recolhida no ícone da lupa, como no Gemini; fica aberta enquanto houver um termo.
  const [searchOpen, setSearchOpen] = useState(false);
  const searchWrap = useRef<HTMLDivElement>(null);
  // Ao abrir a busca pela lupa, o cursor já vai para o campo.
  useEffect(() => {
    if (searchOpen) searchWrap.current?.querySelector('input')?.focus();
  }, [searchOpen]);
  /** Conversa sendo renomeada e onde (na lista ou no cabeçalho): um campo só, para o foco não pular entre dois. */
  const [renaming, setRenaming] = useState<{ id: string; at: 'list' | 'header' } | null>(null);
  const chats = useChats(search);

  const scroller = useRef<HTMLDivElement>(null);
  const aside = useRef<HTMLElement>(null);
  const stick = useRef(true);
  const [showJump, setShowJump] = useState(false);

  const skills = useMemo(() => config.data?.skills ?? [], [config.data]);
  /** Conversa nova, ainda sem mensagens: saudação, sugestões e o composer no centro da tela. */
  const empty = !chatId && thread.messages.length === 0;
  // Saudação parada: depois de ~10 s sem digitar, clicar ou rolar, o Amicus boceja (2,8 s); parado ainda, boceja de novo
  // a cada 30 s. Qualquer atividade recomeça a contagem.
  const [yawn, setYawn] = useState(false);
  useEffect(() => {
    if (!empty) {
      setYawn(false);
      return;
    }
    let idle: ReturnType<typeof setTimeout> | undefined;
    let stop: ReturnType<typeof setTimeout> | undefined;
    const arm = (ms: number) => {
      clearTimeout(idle);
      idle = setTimeout(() => {
        setYawn(true);
        stop = setTimeout(() => { setYawn(false); arm(30_000); }, 2_800);
      }, ms);
    };
    const reset = () => {
      clearTimeout(stop);
      setYawn(false);
      arm(10_000);
    };
    const events = ['keydown', 'pointerdown', 'input', 'wheel'] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    arm(10_000);
    return () => {
      clearTimeout(idle);
      clearTimeout(stop);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [empty]);
  const mentionTypes = useMemo<MentionType[]>(() => config.data?.mentionTypes ?? [], [config.data]);
  const provider = feature.status?.provider ?? null;

  // ---------- conversa em curso ----------

  const patchAssistant = useCallback((fn: (m: ChatMessage) => ChatMessage) => {
    setThread((t) => ({ ...t, messages: t.messages.map((m) => (m.id === streamingId.current ? fn(m) : m)) }));
  }, [setThread]);
  const replaceAssistant = useCallback((message: ChatMessage) => {
    setThread((t) => ({ ...t, messages: t.messages.map((m) => (m.id === streamingId.current ? message : m)) }));
  }, [setThread]);

  const flushText = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    const chunk = pendingText.current;
    if (!chunk) return;
    pendingText.current = '';
    patchAssistant((m) => {
      const parts = [...m.parts];
      const last = parts.at(-1);
      if (last?.type === 'text') parts[parts.length - 1] = { ...last, text: last.text + chunk };
      else parts.push({ type: 'text', text: chunk.replace(/^\n+/, '') });
      return { ...m, parts };
    });
  }, [patchAssistant]);

  const stop = useCallback(() => {
    stream.current?.abort();
    stream.current = null;
  }, []);

  /** Depois de parar ou cair, relê a conversa gravada (o servidor guarda a resposta até onde chegou). */
  const scheduleSync = useCallback((delay = 1200) => {
    clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(() => {
      const id = threadRef.current.id;
      if (id && !stream.current) void qc.invalidateQueries({ queryKey: CHAT_KEYS.detail(id) });
      void qc.invalidateQueries({ queryKey: CHAT_KEYS.lists });
    }, delay);
  }, [qc]);

  useEffect(() => () => {
    stream.current?.abort();
    clearTimeout(syncTimer.current);
    cancelAnimationFrame(frame.current);
  }, []);

  // Trocou de conversa (menu lateral, voltar do navegador, nova conversa): a resposta em curso para e a tela recomeça.
  useEffect(() => {
    if ((chatId ?? null) === threadRef.current.id) return;
    stop();
    pendingText.current = '';
    stick.current = true;
    setRenaming(null);
    setThread(() => ({ id: chatId ?? null, chat: null, messages: [] }));
    setMobileOpen(false);
  }, [chatId, setThread, stop]);

  // Conversa gravada: entra na tela quando chega (nunca no meio de uma resposta). Se o servidor ainda não gravou a
  // resposta interrompida, a da tela fica no fim até a próxima leitura.
  useEffect(() => {
    const data = detail.data;
    if (!data || data.chat.id !== threadRef.current.id || stream.current) return;
    const tail = threadRef.current.messages.at(-1);
    const keep = tail?.id.startsWith(LOCAL_ASSISTANT) && tail.status !== 'STREAMING' && data.messages.at(-1)?.role === 'USER';
    setThread(() => ({ id: data.chat.id, chat: data.chat, messages: keep && tail ? [...data.messages, tail] : data.messages }));
  }, [detail.data, setThread]);

  // Envio que falhou antes de começar: o texto volta para a caixa que estiver na tela.
  useEffect(() => {
    if (!restoreValue || !composer.current) return;
    composer.current.restore(restoreValue);
    setRestoreValue(null);
  }, [restoreValue]);

  const run = async (body: SendBody, optimistic: ChatMessage | null, restore?: ComposerSubmit) => {
    stop();
    const controller = new AbortController();
    stream.current = controller;
    toolIndex.current = new Map();
    pendingText.current = '';
    stick.current = true;
    setBusy(true);
    setAnnounce('O Amicus está respondendo…');
    streamingId.current = `${LOCAL_ASSISTANT}${Date.now()}`;
    const assistant: ChatMessage = {
      id: streamingId.current, role: 'ASSISTANT', content: '', parts: [], mentions: [], skill: null, proposals: [], status: 'STREAMING', error: null,
      provider, createdAt: new Date().toISOString(),
    };
    setThread((t) => ({ ...t, messages: [...t.messages, ...(optimistic ? [optimistic] : []), assistant] }));
    let started = false;
    let finished = false;
    try {
      await streamChat(body, {
        onStart: ({ chat, message }) => {
          started = true;
          setThread((t) => ({
            ...t,
            id: chat?.id ?? t.id,
            chat: chat ?? t.chat,
            // A miniatura local das imagens continua na mensagem gravada (o servidor não devolve o arquivo).
            messages: optimistic ? t.messages.map((m) => (m.id === optimistic.id ? { ...message, parts: message.parts.map((p, i) => (p.type === 'attachment' && optimistic.parts[i]?.type === 'attachment' ? { ...p, preview: (optimistic.parts[i] as { preview?: string | null }).preview ?? null } : p)) } : m)) : t.messages,
          }));
          if (chat && !body.chatId) navigate(`/app/captain/${chat.id}`, { replace: true });
          void qc.invalidateQueries({ queryKey: CHAT_KEYS.lists });
        },
        onText: (text) => {
          pendingText.current += text;
          if (!frame.current) frame.current = requestAnimationFrame(flushText);
        },
        onTool: (e) => {
          flushText();
          patchAssistant((m) => {
            const parts = [...m.parts, { type: 'tool' as const, name: e.name, label: e.label, summary: null }];
            toolIndex.current.set(e.index, parts.length - 1);
            return { ...m, parts };
          });
        },
        onToolDone: (e) => {
          flushText();
          patchAssistant((m) => {
            const at = toolIndex.current.get(e.index);
            const part = at === undefined ? undefined : m.parts[at];
            if (at === undefined || part?.type !== 'tool') return m;
            const parts = [...m.parts];
            parts[at] = { ...part, summary: e.summary };
            return { ...m, parts };
          });
        },
        onProposal: (proposal) => patchAssistant((m) => ({ ...m, proposals: [...m.proposals, proposal] })),
        onDone: ({ message, chat }) => {
          finished = true;
          flushText();
          replaceAssistant(message);
          if (chat) setThread((t) => ({ ...t, chat }));
        },
        onError: ({ message, assistant: saved }) => {
          finished = true;
          flushText();
          if (saved) replaceAssistant(saved);
          else patchAssistant((m) => ({ ...m, status: 'FAILED', error: message }));
        },
      }, controller.signal);
      if (!finished) {
        flushText();
        patchAssistant((m) => ({ ...m, status: 'FAILED', error: 'A resposta foi interrompida antes do fim. Tente de novo.' }));
        scheduleSync();
      }
    } catch (e) {
      flushText();
      if (isAbortError(e)) {
        patchAssistant((m) => ({ ...m, status: 'STOPPED' }));
        scheduleSync();
      } else if (!started && e instanceof ApiError) {
        // Nada começou (Amicus indisponível, teto do mês, muitas perguntas seguidas): a pergunta volta para a caixa.
        setThread((t) => ({ ...t, messages: t.messages.filter((m) => m.id !== streamingId.current && m.id !== optimistic?.id) }));
        if (restore) setRestoreValue(restore);
        toast.error(errorMessage(e));
        if (body.regenerate) scheduleSync(0);
      } else {
        patchAssistant((m) => ({ ...m, status: 'FAILED', error: 'A conexão caiu antes do fim da resposta. Tente de novo.' }));
        scheduleSync();
      }
    } finally {
      if (stream.current === controller) stream.current = null;
      setBusy(!!stream.current);
      if (!stream.current) setAnnounce(finished ? 'Resposta do Amicus pronta.' : '');
      void qc.invalidateQueries({ queryKey: CHAT_KEYS.lists });
      const id = threadRef.current.id;
      if (finished && id) {
        // A tela já tem a conversa gravada: vai para o cache sem reler do servidor. Antes, cancela uma leitura em curso
        // (o cancelamento devolve o estado anterior e apagaria o que for gravado antes de ele terminar).
        await qc.cancelQueries({ queryKey: CHAT_KEYS.detail(id) });
        const t = threadRef.current;
        if (!stream.current && t.id === id && t.chat) qc.setQueryData(CHAT_KEYS.detail(id), { chat: t.chat, messages: t.messages });
      }
    }
  };

  const send = async (value: ComposerSubmit) => {
    if (busy) return;
    if (!threadRef.current.id && !threadRef.current.messages.length) rememberDock();
    const files = value.attachments ?? [];
    const optimistic: ChatMessage = {
      id: `local-${Date.now()}`, role: 'USER', content: value.content,
      parts: files.map((a) => ({ type: 'attachment' as const, name: a.name, mime: a.type, size: a.size, preview: a.preview })),
      mentions: value.mentions, skill: value.skill?.id ?? null, proposals: [], status: 'OK', error: null, provider: null, createdAt: new Date().toISOString(),
    };
    let attachments: Awaited<ReturnType<typeof attachmentBody>>[] = [];
    try {
      attachments = await Promise.all(files.map(attachmentBody));
    } catch {
      toast.error('Não foi possível ler os arquivos anexados.');
      setRestoreValue(value);
      return;
    }
    void run({
      chatId: threadRef.current.id, content: value.content, mentions: value.mentions.map(({ type, id }) => ({ type, id })), skill: value.skill?.id ?? null,
      ...(attachments.length ? { attachments } : {}),
    }, optimistic, value);
  };

  const regenerate = () => {
    const id = threadRef.current.id;
    if (busy || !id) return;
    setThread((t) => ({ ...t, messages: t.messages.at(-1)?.role === 'ASSISTANT' ? t.messages.slice(0, -1) : t.messages }));
    void run({ chatId: id, regenerate: true }, null);
  };

  const suggest = (skill: ChatSkill) => {
    if (INSTANT.has(skill.id) && !skill.mention) void send({ content: '', mentions: [], skill, attachments: [] });
    else composer.current?.applySkill(skill);
  };

  // Vindo de outra tela (ex.: "Conversar sobre este processo"): a caixa já chega com o item citado, a habilidade e o texto.
  useEffect(() => {
    if (!prefill || !config.data || !composer.current) return;
    const mention = prefill.mention && config.data.mentionTypes.includes(prefill.mention.type) ? { ...prefill.mention, label: prefill.mention.label || MENTION_META[prefill.mention.type].label } : null;
    composer.current.prefill({ text: prefill.text, skill: skills.find((s) => s.id === prefill.skill) ?? null, mention });
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
  }, [config.data, prefill, skills, feature.visible, navigate, location.pathname, location.search]);

  // Gaveta do celular: o foco entra nela ao abrir.
  useEffect(() => {
    if (mobileOpen) aside.current?.querySelector<HTMLElement>('[data-new-chat]')?.focus();
  }, [mobileOpen]);

  // ---------- rolagem ----------

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
    stick.current = atBottom;
    setShowJump(!atBottom);
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [thread.messages]);
  const jump = () => {
    const el = scroller.current;
    if (!el) return;
    stick.current = true;
    setShowJump(false);
    el.scrollTo?.({ top: el.scrollHeight, behavior: 'smooth' });
  };

  // ---------- transição entre a conversa nova e a conversa em curso ----------

  // O composer é um só nas duas telas (não perde o foco nem o texto): ao enviar a primeira mensagem ele desliza do
  // centro para o rodapé, e ao começar outra conversa volta ao centro (FLIP: mede antes e depois e anima a diferença).
  const dock = useRef<HTMLDivElement>(null);
  const dockTop = useRef<number | null>(null);
  const rememberDock = () => {
    dockTop.current = dock.current?.getBoundingClientRect().top ?? null;
  };
  useLayoutEffect(() => {
    const el = dock.current;
    const from = dockTop.current;
    dockTop.current = null;
    if (!el || from === null || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
    const delta = from - el.getBoundingClientRect().top;
    if (Math.abs(delta) > 1) el.animate?.([{ transform: `translateY(${delta}px)` }, { transform: 'none' }], { duration: 360, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  }, [empty]);

  // ---------- conversas ----------

  const newChat = () => {
    setMobileOpen(false);
    if (!chatId && !threadRef.current.messages.length) return composer.current?.focus();
    rememberDock();
    navigate('/app/captain');
  };

  const updateChat = async (chat: ChatSummary, body: { title?: string; pinned?: boolean }) => {
    try {
      const updated = await api.patch<ChatSummary>(`/captain/chats/${chat.id}`, body);
      if (threadRef.current.id === chat.id) setThread((t) => ({ ...t, chat: { ...(t.chat ?? chat), ...updated } }));
      void qc.invalidateQueries({ queryKey: CHAT_KEYS.lists });
      void qc.invalidateQueries({ queryKey: CHAT_KEYS.detail(chat.id) });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const removeChat = async (chat: ChatSummary) => {
    const ok = await confirm({ title: 'Excluir conversa?', message: `“${chat.title}” e as mensagens dela serão excluídas. Itens criados a partir dela continuam no Orvya.`, confirmLabel: 'Excluir', danger: true });
    if (!ok) return;
    try {
      await api.del(`/captain/chats/${chat.id}`);
      qc.removeQueries({ queryKey: CHAT_KEYS.detail(chat.id) });
      void qc.invalidateQueries({ queryKey: CHAT_KEYS.lists });
      if (threadRef.current.id === chat.id) navigate('/app/captain', { replace: true });
      toast.success('Conversa excluída.');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const chatMenu = (chat: ChatSummary, at: 'list' | 'header') => [
    { label: chat.pinned ? 'Desafixar' : 'Fixar', icon: <Icon name="star" size="sm" aria-hidden />, onClick: () => void updateChat(chat, { pinned: !chat.pinned }) },
    { label: 'Renomear', icon: <Icon name="edit" size="sm" aria-hidden />, onClick: () => setRenaming({ id: chat.id, at }) },
    { separator: true },
    { label: 'Excluir', icon: <Icon name="trash-alt" size="sm" aria-hidden />, danger: true, onClick: () => void removeChat(chat) },
  ];

  // ---------- tela ----------

  if (status.isPending) return <div data-full-bleed className="flex h-[calc(100dvh-var(--shell-header-h)-var(--shell-top-offset))] items-center justify-center"><div className="w-64"><Skeleton height={40} /></div></div>;
  if (!feature.visible) {
    return (
      <div className="py-10">
        <h1 className="sr-only">Amicus</h1>
        <EmptyState
          title="O Amicus não está ativo neste escritório"
          description="O Amicus responde perguntas sobre processos, prazos, publicações e clientes, calcula prazos e redige minutas. Quem administra o escritório liga em Configurações › Amicus."
          action={perms.can('admin.access') ? <Button asChild className="captain-button"><Link to="/app/config/captain">Abrir as configurações do Amicus</Link></Button> : undefined}
        />
      </div>
    );
  }

  const groups = groupChats(chats.data ?? []);
  const first = me.user.name.trim().split(/\s+/)[0] ?? '';
  const loadingChat = !!chatId && thread.messages.length === 0 && detail.isPending;
  const missing = !!chatId && detail.error instanceof ApiError && detail.error.status === 404 && thread.messages.length === 0;
  const title = thread.chat?.title ?? (chatId ? (chats.data?.find((c) => c.id === chatId)?.title ?? '') : 'Nova conversa');
  const lastIndex = thread.messages.length - 1;
  const suggestions = SUGGESTED.map((id) => skills.find((s) => s.id === id)).filter((s): s is ChatSkill => !!s);
  const composerProps = {
    skills, mentionTypes, usable: feature.usable, unusableReason: feature.reason, busy, provider,
    onSubmit: send, onStop: stop, onNewChat: thread.messages.length ? newChat : undefined,
  };
  const onPageKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (mobileOpen) setMobileOpen(false);
    else if (busy) stop();
  };

  return (
    // Escape fecha a gaveta do celular ou para a resposta em qualquer ponto da página (o composer, os menus e o renomear
    // tratam o deles antes).
    <div data-full-bleed onKeyDown={onPageKeyDown} className="relative flex h-[calc(100dvh-var(--shell-header-h)-var(--shell-top-offset))] min-h-[480px] w-full overflow-hidden">
      <p className="sr-only" role="status">{announce}</p>
      {/* O painel abre e fecha deslizando: no computador a largura vai de 0 a 18 rem (o conteúdo tem largura fixa e não se
          espreme); no celular a gaveta entra pela esquerda e o fundo escurece junto. Fechado, fica `invisible` (fora do
          teclado e dos leitores de tela) só depois que a animação termina. */}
      <button
        type="button"
        aria-label="Fechar as conversas"
        tabIndex={-1}
        className={cn(
          'fixed inset-0 z-40 bg-black/40 duration-300 ease-[cubic-bezier(.2,0,0,1)] motion-reduce:transition-none md:hidden',
          mobileOpen ? 'opacity-100 transition-opacity' : 'invisible opacity-0 transition-[opacity,visibility]',
        )}
        onClick={() => setMobileOpen(false)}
      />
      <aside
        ref={aside}
        aria-label="Conversas com o Amicus"
        className={cn(
          'flex shrink-0 overflow-hidden bg-background duration-300 ease-[cubic-bezier(.2,0,0,1)] motion-reduce:transition-none',
          // A visibilidade só anima ao fechar: ao abrir o painel já fica visível (e focável) desde o primeiro quadro.
          'md:border-r md:border-border',
          sidebarOpen ? 'md:w-72 md:transition-[width,border-color]' : 'md:invisible md:w-0 md:border-transparent md:transition-[width,border-color,visibility]',
          'max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-50 max-md:w-[85vw] max-md:max-w-80 max-md:shadow-xl',
          mobileOpen ? 'max-md:translate-x-0 max-md:transition-transform' : 'max-md:invisible max-md:-translate-x-full max-md:transition-[transform,visibility]',
        )}
      >
        <div className="flex h-full w-72 shrink-0 flex-col max-md:w-full">
        {/* Barra no estilo do Gemini: marca, lupa e recolher no topo; "Novo chat" como item de navegação; o histórico em
            linhas de pílula, sem fundo em repouso, com os grupos em texto discreto. */}
        <div className="flex h-12 items-center gap-1 pr-2 pl-4">
          <span className="flex min-w-0 flex-1 items-center gap-2 text-base font-medium">
            <CaptainMark size={20} />
            <span className="captain-text truncate">Amicus</span>
          </span>
          <IconButton
            size="icon-sm"
            label={searchOpen || search ? 'Fechar a busca' : 'Buscar'}
            aria-expanded={searchOpen || !!search}
            onClick={() => {
              const opened = searchOpen || !!search;
              setSearchOpen(!opened);
              if (opened) setSearch('');
            }}
          >
            <Icon name="search" size="md" aria-hidden />
          </IconButton>
          <IconButton size="icon-sm" label="Esconder as conversas" className="max-md:hidden" onClick={() => setSidebarOpen(false)}>
            <Icon name="sidebar" size="md" aria-hidden />
          </IconButton>
          <IconButton size="icon-sm" label="Fechar as conversas" className="md:hidden" onClick={() => setMobileOpen(false)}>
            <Icon name="times" size="md" aria-hidden />
          </IconButton>
        </div>
        {/* A busca desce e sobe deslizando (a linha da grade vai de 0fr à altura do campo), em formato de pílula. Fechada,
            fica `invisible` depois da animação, fora do teclado e dos leitores de tela. */}
        <div
          ref={searchWrap}
          className={cn(
            'grid duration-300 ease-[cubic-bezier(.2,0,0,1)] motion-reduce:transition-none',
            // A visibilidade só anima ao fechar (some no fim); ao abrir já fica visível, para o foco ir direto ao campo.
            searchOpen || search ? 'grid-rows-[1fr] opacity-100 transition-[grid-template-rows,opacity]' : 'invisible grid-rows-[0fr] opacity-0 transition-[grid-template-rows,opacity,visibility]',
          )}
        >
          <div className="min-h-0 overflow-hidden">
            <div className="px-3 pt-0.5 pb-2">
              <SearchBox value={search} onCommit={setSearch} commitDelay={250} inputLabel="Buscar nas conversas" placeholder="Buscar nas conversas…"
                className="w-full [&_[data-slot=input-group]]:rounded-full" />
            </div>
          </div>
        </div>
        <div className="px-2 pt-1 pb-2">
          <button
            type="button"
            data-new-chat
            onClick={newChat}
            className={cn(
              'flex h-10 w-full items-center gap-3 rounded-full px-3 text-sm text-foreground transition-colors hover:bg-action-hover',
              !chatId && 'bg-accent font-medium text-accent-foreground',
            )}
          >
            <Icon name="pen-to-square" size="md" aria-hidden /> Novo chat
          </button>
        </div>
        <nav aria-label="Histórico de conversas" className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {chats.isPending && <div className="flex flex-col gap-2 px-1"><Skeleton height={32} count={4} /></div>}
          {chats.error && <p className="m-0 px-2 text-sm text-destructive">{errorMessage(chats.error)}</p>}
          {chats.data && !chats.data.length && (
            <p className="m-0 px-2 py-4 text-sm text-muted-foreground">{search ? `Nenhuma conversa com “${search}”.` : 'Suas conversas com o Amicus aparecem aqui. Só você as vê.'}</p>
          )}
          {groups.map((group) => (
            <section key={group.label} aria-label={group.label} className="mt-4 first:mt-2">
              <h2 className="m-0 px-3 pb-1.5 text-sm font-normal text-muted-foreground">{group.label}</h2>
              <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                {group.chats.map((chat) => (
                  <li key={chat.id} className="group/chat relative">
                    {renaming?.at === 'list' && renaming.id === chat.id ? (
                      <RenameInput initial={chat.title} onCancel={() => setRenaming(null)} onSave={(value) => { setRenaming(null); if (value !== chat.title) void updateChat(chat, { title: value }); }} />
                    ) : (
                      <>
                        <NavLink
                          to={`/app/captain/${chat.id}`}
                          onClick={() => setMobileOpen(false)}
                          className={({ isActive }) => cn(
                            'flex h-9 items-center gap-2 rounded-full pr-2 pl-3 text-sm group-hover/chat:pr-9 group-focus-within/chat:pr-9 group-has-[[aria-expanded=true]]/chat:pr-9 max-md:pr-9 text-foreground no-underline transition-colors hover:bg-action-hover',
                            isActive && 'bg-accent font-medium text-accent-foreground',
                          )}
                        >
                          <span className="min-w-0 flex-1 truncate">{chat.title}</span>
                          {/* Fixada: a marca à direita, como no Gemini; dá lugar ao menu da conversa no hover. */}
                          {chat.pinned && <Icon name="star" size="xs" aria-label="Fixada" className="shrink-0 text-muted-foreground transition-opacity group-hover/chat:opacity-0 group-focus-within/chat:opacity-0 max-md:hidden" />}
                        </NavLink>
                        <span className="absolute top-1/2 right-1 -translate-y-1/2 opacity-0 transition-opacity group-hover/chat:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 max-md:opacity-100">
                          <Dropdown
                            align="end"
                            trigger={(p) => (
                              <IconButton {...p} size="icon-xs" variant="ghost" label={`Opções da conversa ${chat.title}`}>
                                <Icon name="ellipsis-h" size="sm" aria-hidden />
                              </IconButton>
                            )}
                            items={chatMenu(chat, 'list')}
                          />
                        </span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </nav>
        </div>
      </aside>

      <section className="relative flex min-w-0 flex-1 flex-col" aria-label="Conversa">
        <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-3">
          <IconButton size="icon-sm" label="Mostrar as conversas" className={cn('md:hidden')} onClick={() => setMobileOpen(true)}>
            <Icon name="sidebar" size="md" aria-hidden />
          </IconButton>
          {!sidebarOpen && (
            <>
              <IconButton size="icon-sm" label="Mostrar as conversas" className="max-md:hidden" onClick={() => setSidebarOpen(true)}>
                <Icon name="sidebar" size="md" aria-hidden />
              </IconButton>
              <IconButton size="icon-sm" label="Novo chat" className="max-md:hidden" onClick={newChat}>
                <Icon name="pen-to-square" size="md" aria-hidden />
              </IconButton>
            </>
          )}
          {thread.chat && renaming?.at === 'header' && renaming.id === thread.chat.id ? (
            <div className="min-w-0 flex-1 px-1">
              <RenameInput initial={thread.chat.title} onCancel={() => setRenaming(null)} onSave={(value) => { setRenaming(null); if (thread.chat && value !== thread.chat.title) void updateChat(thread.chat, { title: value }); }} />
            </div>
          ) : (
            <h1 className="m-0 min-w-0 flex-1 truncate px-1 text-sm font-medium">
              {title || (missing ? 'Conversa não encontrada' : detail.error ? 'Conversa' : <span className="text-muted-foreground">Carregando…</span>)}
            </h1>
          )}
          {thread.chat && (
            <Dropdown
              align="end"
              trigger={(p) => (
                <IconButton {...p} size="icon-sm" label="Opções da conversa">
                  <Icon name="ellipsis-h" size="md" aria-hidden />
                </IconButton>
              )}
              items={[...chatMenu(thread.chat, 'header').slice(0, 2), { label: 'Novo chat', icon: <Icon name="pen-to-square" size="sm" aria-hidden />, onClick: newChat }, ...chatMenu(thread.chat, 'header').slice(2)]}
            />
          )}
        </header>

        {!feature.usable && feature.reason && (
          <Banner tone="warning" className="m-3 mb-0" title="O Amicus não pode responder agora">{feature.reason}</Banner>
        )}

        {empty ? (
          <div className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto px-4 py-6">
            <div className="mx-auto mb-4 flex w-full max-w-2xl flex-col items-center text-center motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
              <AmicusAnimated size={48} className="captain-mark mb-3" mode={yawn ? 'yawn' : 'idle'} />
              <h2 className="m-0 text-xl font-semibold tracking-tight">Olá{first ? `, ${first}` : ''} 👋</h2>
              <p className="m-0 mt-1 text-sm text-muted-foreground">Como posso ajudar no escritório hoje?</p>
            </div>
          </div>
        ) : (
          <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-5 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
              {loadingChat && [0, 1].map((n) => (
                <div key={n} className="flex flex-col gap-3">
                  <div className="ml-auto w-2/3"><Skeleton height={36} /></div>
                  <Skeleton height={80} />
                </div>
              ))}
              {missing && (
                <EmptyState
                  compact
                  title="Conversa não encontrada"
                  description="Ela pode ter sido excluída. As conversas com o Amicus são só de quem as começou."
                  action={<Button className="captain-button" onClick={newChat}>Começar uma conversa</Button>}
                />
              )}
              {!missing && detail.error && !(detail.error instanceof ApiError && detail.error.status === 404) && thread.messages.length === 0 && (
                <Banner tone="danger" title="Não foi possível abrir a conversa." action={<Button size="sm" variant="outline" onClick={() => void detail.refetch()}>Tentar de novo</Button>}>
                  {errorMessage(detail.error)}
                </Banner>
              )}
              {thread.messages.map((message, n) =>
                message.role === 'USER'
                  ? <UserMessage key={message.id} message={message} skills={skills} />
                  : <AssistantMessage key={message.id} message={message} last={n === lastIndex} onRegenerate={!busy && feature.usable ? regenerate : undefined} />,
              )}
            </div>
          </div>
        )}
        {showJump && !empty && (
          <IconButton size="icon-sm" variant="outline" label="Ir para o fim da conversa" className="absolute bottom-28 left-1/2 z-10 -translate-x-1/2 rounded-full bg-card shadow-md" onClick={jump}>
            <Icon name="arrow-down" size="sm" aria-hidden />
          </IconButton>
        )}
        {!missing && (
          <div ref={dock} className={cn('mx-auto w-full shrink-0 px-4 pb-2.5', empty ? 'max-w-2xl' : 'max-w-3xl')}>
            <Suggestions skills={suggestions} show={empty && feature.usable} onPick={suggest} />
            <Composer ref={composer} hero={empty} autoFocus {...composerProps} />
            {!empty && (
              <p className="m-0 mt-1.5 text-center text-[11px] text-muted-foreground">O Amicus pode errar. Confira prazos, datas e dados importantes antes de usar.</p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

/**
 * Sugestões da conversa nova, compactas e acima do composer. Ao enviar a primeira mensagem elas se recolhem (altura e
 * opacidade, com transição) e voltam na próxima conversa nova; recolhidas, saem do foco e da leitura de tela.
 */
function Suggestions({ skills, show, onPick }: { skills: ChatSkill[]; show: boolean; onPick: (skill: ChatSkill) => void }) {
  const visible = show && skills.length > 0;
  return (
    <div
      inert={!visible}
      aria-hidden={!visible || undefined}
      className={cn(
        'grid transition-[grid-template-rows,opacity,margin-bottom] duration-300 ease-out motion-reduce:transition-none',
        visible ? 'mb-1.5 grid-rows-[1fr] opacity-100' : 'mb-0 grid-rows-[0fr] opacity-0',
      )}
    >
      <div className="min-h-0 overflow-hidden">
        {/* O respiro de 4 px deixa o anel de foco dos botões aparecer inteiro dentro do recorte. */}
        <ul aria-label="Sugestões" className="m-0 flex list-none flex-wrap justify-center gap-1.5 p-1">
          {skills.map((skill) => (
            <li key={skill.id}>
              <button
                type="button"
                title={skill.description}
                onClick={() => onPick(skill)}
                className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border bg-card px-2.5 text-xs text-foreground transition-colors hover:border-(--captain-line) hover:bg-(--captain-soft)"
              >
                <Icon name={skillIcon(skill.id)} size="xs" aria-hidden className="captain-mark" />
                {skill.label}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function RenameInput({ initial, onSave, onCancel }: { initial: string; onSave: (value: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    const title = value.trim();
    if (save && title) onSave(title.slice(0, 120));
    else onCancel();
  };
  return (
    <input
      // Campo aberto pela ação "Renomear": já recebe o foco com o nome selecionado.
      autoFocus
      aria-label="Nome da conversa"
      value={value}
      maxLength={120}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
      }}
      className="h-9 w-full rounded-md border border-(--captain-line) bg-background px-2 text-sm outline-none focus:shadow-[0_0_0_3px_var(--captain-glow)]"
    />
  );
}
