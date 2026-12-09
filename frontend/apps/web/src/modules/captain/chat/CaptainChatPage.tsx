import {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { Link, NavLink, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Banner,
  Button,
  Dropdown,
  EmptyState,
  Icon,
  IconButton,
  SearchBox,
  Skeleton,
  isAbortError,
  useConfirm,
  useToast,
  type MenuItem,
} from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ApiError, api, errorMessage } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import { CaptainFace } from '@/modules/captain/avatar';
import { CaptainMark } from '@/modules/captain/icons';
import { useCaptainFeature, useCaptainStatus } from '../api';
import type { CaptainChatPrefill } from '../CaptainChatButton';
import {
  CHAT_KEYS,
  MENTION_META,
  streamChat,
  useChat,
  useChatConfig,
  useChats,
  type ChatMessage,
  type ChatPart,
  type ChatSkill,
  type ChatSummary,
  type MentionType,
  type SendBody,
} from './api';
import { Composer, type ComposerHandle, type ComposerSubmit } from './Composer';
import { useCaptainAvatarState } from './avatarState';
import { attachmentBody } from './attachments';
import { AssistantMessage, UserMessage } from './MessageView';

/** Mensagens do Captain montadas na tela (ainda chegando, ou interrompidas antes de o servidor mandar a versão gravada). */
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
    const label = chat.pinned
      ? 'Fixadas'
      : at >= today
        ? 'Hoje'
        : at >= today - DAY
          ? 'Ontem'
          : at >= today - 7 * DAY
            ? 'Últimos 7 dias'
            : at >= today - 30 * DAY
              ? 'Últimos 30 dias'
              : 'Mais antigas';
    const group = groups.find((g) => g.label === label);
    if (group) group.chats.push(chat);
    else groups.push({ label, chats: [chat] });
  }
  return groups;
}

/**
 * Chat do Captain (o botão "Captain" do cabeçalho): página inteira com as conversas da pessoa à esquerda, como
 * nos chats de IA. O Captain consulta o escritório com as permissões de quem pergunta (processos, contatos, atividades,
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

  // Como no painel do Copilot do Chatwoot, o histórico não fica sempre à vista: ele toma o lugar da conversa quando a
  // pessoa pede, e sai assim que ela abre uma conversa (`components-next/copilot/Copilot.vue`).
  const [showHistory, setShowHistory] = useState(false);
  /** Termo da busca nas conversas guardadas; o campo mora dentro do histórico. */
  const [search, setSearch] = useState('');
  /** Conversa sendo renomeada e onde (na lista ou no cabeçalho): um campo só, para o foco não pular entre dois. */
  const [renaming, setRenaming] = useState<{ id: string; at: 'list' | 'header' } | null>(null);
  const chats = useChats(search);

  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [showJump, setShowJump] = useState(false);

  const skills = useMemo(() => config.data?.skills ?? [], [config.data]);
  /** Conversa nova, ainda sem mensagens: saudação, sugestões e o composer no centro da tela. */
  const empty = !chatId && thread.messages.length === 0;
  const [typing, setTyping] = useState(false);
  const mentionTypes = useMemo<MentionType[]>(() => config.data?.mentionTypes ?? [], [config.data]);

  // ---------- conversa em curso ----------

  const patchAssistant = useCallback(
    (fn: (m: ChatMessage) => ChatMessage) => {
      setThread((t) => ({
        ...t,
        messages: t.messages.map((m) => (m.id === streamingId.current ? fn(m) : m)),
      }));
    },
    [setThread],
  );
  const replaceAssistant = useCallback(
    (message: ChatMessage) => {
      setThread((t) => ({
        ...t,
        messages: t.messages.map((m) => (m.id === streamingId.current ? message : m)),
      }));
    },
    [setThread],
  );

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
  const scheduleSync = useCallback(
    (delay = 1200) => {
      clearTimeout(syncTimer.current);
      syncTimer.current = setTimeout(() => {
        const id = threadRef.current.id;
        if (id && !stream.current) void qc.invalidateQueries({ queryKey: CHAT_KEYS.detail(id) });
        void qc.invalidateQueries({ queryKey: CHAT_KEYS.lists });
      }, delay);
    },
    [qc],
  );

  useEffect(
    () => () => {
      stream.current?.abort();
      clearTimeout(syncTimer.current);
      cancelAnimationFrame(frame.current);
    },
    [],
  );

  // Trocou de conversa (menu lateral, voltar do navegador, nova conversa): a resposta em curso para e a tela recomeça.
  useEffect(() => {
    if ((chatId ?? null) === threadRef.current.id) return;
    stop();
    pendingText.current = '';
    stick.current = true;
    setRenaming(null);
    setThread(() => ({ id: chatId ?? null, chat: null, messages: [] }));
    setShowHistory(false);
  }, [chatId, setThread, stop]);

  // Conversa gravada: entra na tela quando chega (nunca no meio de uma resposta). Se o servidor ainda não gravou a
  // resposta interrompida, a da tela fica no fim até a próxima leitura.
  useEffect(() => {
    const data = detail.data;
    if (!data || data.chat.id !== threadRef.current.id || stream.current) return;
    const tail = threadRef.current.messages.at(-1);
    const keep =
      tail?.id.startsWith(LOCAL_ASSISTANT) &&
      tail.status !== 'STREAMING' &&
      data.messages.at(-1)?.role === 'USER';
    setThread(() => ({
      id: data.chat.id,
      chat: data.chat,
      messages: keep && tail ? [...data.messages, tail] : data.messages,
    }));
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
    setAnnounce('O Captain está respondendo…');
    streamingId.current = `${LOCAL_ASSISTANT}${Date.now()}`;
    const assistant: ChatMessage = {
      id: streamingId.current,
      role: 'ASSISTANT',
      content: '',
      parts: [],
      mentions: [],
      skill: null,
      proposals: [],
      status: 'STREAMING',
      error: null,
      createdAt: new Date().toISOString(),
    };
    setThread((t) => ({ ...t, messages: [...t.messages, ...(optimistic ? [optimistic] : []), assistant] }));
    let started = false;
    let finished = false;
    try {
      await streamChat(
        body,
        {
          onStart: ({ chat, message }) => {
            started = true;
            setThread((t) => ({
              ...t,
              id: chat?.id ?? t.id,
              chat: chat ?? t.chat,
              // A miniatura local das imagens continua na mensagem gravada (o servidor não devolve o arquivo).
              messages: optimistic
                ? t.messages.map((m) =>
                    m.id === optimistic.id
                      ? {
                          ...message,
                          parts: message.parts.map((p, i) =>
                            p.type === 'attachment' && optimistic.parts[i]?.type === 'attachment'
                              ? {
                                  ...p,
                                  preview:
                                    (optimistic.parts[i] as { preview?: string | null }).preview ?? null,
                                }
                              : p,
                          ),
                        }
                      : m,
                  )
                : t.messages,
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
              const parts = [
                ...m.parts,
                { type: 'tool' as const, name: e.name, label: e.label, summary: null },
              ];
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
        },
        controller.signal,
      );
      if (!finished) {
        flushText();
        patchAssistant((m) => ({
          ...m,
          status: 'FAILED',
          error: 'A resposta foi interrompida antes do fim. Tente de novo.',
        }));
        scheduleSync();
      }
    } catch (e) {
      flushText();
      if (isAbortError(e)) {
        patchAssistant((m) => ({ ...m, status: 'STOPPED' }));
        scheduleSync();
      } else if (!started && e instanceof ApiError) {
        // Nada começou (Captain indisponível, teto do mês, muitas perguntas seguidas): a pergunta volta para a caixa.
        setThread((t) => ({
          ...t,
          messages: t.messages.filter((m) => m.id !== streamingId.current && m.id !== optimistic?.id),
        }));
        if (restore) setRestoreValue(restore);
        toast.error(errorMessage(e));
        if (body.regenerate) scheduleSync(0);
      } else {
        patchAssistant((m) => ({
          ...m,
          status: 'FAILED',
          error: 'A conexão caiu antes do fim da resposta. Tente de novo.',
        }));
        scheduleSync();
      }
    } finally {
      if (stream.current === controller) stream.current = null;
      setBusy(!!stream.current);
      if (!stream.current) setAnnounce(finished ? 'Resposta do Captain pronta.' : '');
      void qc.invalidateQueries({ queryKey: CHAT_KEYS.lists });
      const id = threadRef.current.id;
      if (finished && id) {
        // A tela já tem a conversa gravada: vai para o cache sem reler do servidor. Antes, cancela uma leitura em curso
        // (o cancelamento devolve o estado anterior e apagaria o que for gravado antes de ele terminar).
        await qc.cancelQueries({ queryKey: CHAT_KEYS.detail(id) });
        const t = threadRef.current;
        if (!stream.current && t.id === id && t.chat)
          qc.setQueryData(CHAT_KEYS.detail(id), { chat: t.chat, messages: t.messages });
      }
    }
  };

  const send = async (value: ComposerSubmit) => {
    if (busy) return;
    if (!threadRef.current.id && !threadRef.current.messages.length) rememberDock();
    const files = value.attachments ?? [];
    const optimistic: ChatMessage = {
      id: `local-${Date.now()}`,
      role: 'USER',
      content: value.content,
      parts: files.map((a) => ({
        type: 'attachment' as const,
        name: a.name,
        mime: a.type,
        size: a.size,
        preview: a.preview,
      })),
      mentions: value.mentions,
      skill: value.skill?.id ?? null,
      proposals: [],
      status: 'OK',
      error: null,
      createdAt: new Date().toISOString(),
    };
    let attachments: Awaited<ReturnType<typeof attachmentBody>>[] = [];
    try {
      attachments = await Promise.all(files.map(attachmentBody));
    } catch {
      toast.error('Não foi possível ler os arquivos anexados.');
      setRestoreValue(value);
      return;
    }
    void run(
      {
        chatId: threadRef.current.id,
        content: value.content,
        mentions: value.mentions.map(({ type, id }) => ({ type, id })),
        skill: value.skill?.id ?? null,
        ...(attachments.length ? { attachments } : {}),
      },
      optimistic,
      value,
    );
  };

  const regenerate = () => {
    const id = threadRef.current.id;
    if (busy || !id) return;
    setThread((t) => ({
      ...t,
      messages: t.messages.at(-1)?.role === 'ASSISTANT' ? t.messages.slice(0, -1) : t.messages,
    }));
    void run({ chatId: id, regenerate: true }, null);
  };

  const suggest = (skill: ChatSkill) => {
    if (INSTANT.has(skill.id) && !skill.mention)
      void send({ content: '', mentions: [], skill, attachments: [] });
    else composer.current?.applySkill(skill);
  };

  // Vindo de outra tela (ex.: "Conversar sobre este processo"): a caixa já chega com o item citado, a habilidade e o texto.
  useEffect(() => {
    if (!prefill || !config.data || !composer.current) return;
    const mention =
      prefill.mention && config.data.mentionTypes.includes(prefill.mention.type)
        ? { ...prefill.mention, label: prefill.mention.label || MENTION_META[prefill.mention.type].label }
        : null;
    composer.current.prefill({
      text: prefill.text,
      skill: skills.find((s) => s.id === prefill.skill) ?? null,
      mention,
    });
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
  }, [config.data, prefill, skills, feature.visible, navigate, location.pathname, location.search]);

  // O histórico recebe o foco ao abrir, para quem usa teclado não precisar procurar onde a tela mudou.
  const history = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (showHistory) history.current?.querySelector<HTMLElement>('[data-new-chat]')?.focus();
  }, [showHistory]);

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
    if (Math.abs(delta) > 1)
      el.animate?.([{ transform: `translateY(${delta}px)` }, { transform: 'none' }], {
        duration: 360,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      });
  }, [empty]);

  // ---------- conversas ----------

  const newChat = () => {
    setShowHistory(false);
    if (!chatId && !threadRef.current.messages.length) return composer.current?.focus();
    rememberDock();
    navigate('/app/captain');
  };

  const updateChat = async (chat: ChatSummary, body: { title?: string; pinned?: boolean }) => {
    try {
      const updated = await api.patch<ChatSummary>(`/captain/chats/${chat.id}`, body);
      if (threadRef.current.id === chat.id)
        setThread((t) => ({ ...t, chat: { ...(t.chat ?? chat), ...updated } }));
      void qc.invalidateQueries({ queryKey: CHAT_KEYS.lists });
      void qc.invalidateQueries({ queryKey: CHAT_KEYS.detail(chat.id) });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const removeChat = async (chat: ChatSummary) => {
    const ok = await confirm({
      title: 'Excluir conversa?',
      message: `“${chat.title}” e as mensagens dela serão excluídas. Itens criados a partir dela continuam no Orvya.`,
      confirmLabel: 'Excluir',
      danger: true,
    });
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
    {
      label: chat.pinned ? 'Desafixar' : 'Fixar',
      icon: <Icon name="pin" size="sm" aria-hidden />,
      onClick: () => void updateChat(chat, { pinned: !chat.pinned }),
    },
    {
      label: 'Renomear',
      icon: <Icon name="edit" size="sm" aria-hidden />,
      onClick: () => setRenaming({ id: chat.id, at }),
    },
    { separator: true },
    {
      label: 'Excluir',
      icon: <Icon name="trash-alt" size="sm" aria-hidden />,
      danger: true,
      onClick: () => void removeChat(chat),
    },
  ];

  // O rosto do Captain acima do composer, como no Copilot do Chatwoot: ele procura, trabalha, pensa, digita junto,
  // comemora a resposta pronta e dorme parado. A consulta em curso é a que ainda não tem resumo.
  const tail = thread.messages.at(-1);
  const live = tail?.role === 'ASSISTANT' && tail.status === 'STREAMING' ? tail : null;
  const runningTool =
    live?.parts.filter((p): p is Extract<ChatPart, { type: 'tool' }> => p.type === 'tool').at(-1) ?? null;
  const avatar = useCaptainAvatarState({
    working: busy,
    step: runningTool === null ? null : { name: runningTool.name, failed: false },
    typing,
    finished:
      busy || tail?.role !== 'ASSISTANT' || tail.status === 'STREAMING'
        ? null
        : tail.status === 'FAILED'
          ? 'failed'
          : 'ok',
  });
  /** A frase ao lado do avatar: repete o que a consulta em curso está fazendo, ou que ele está pensando. */
  const avatarStatus =
    runningTool !== null && runningTool.summary === null
      ? `${runningTool.label}…`
      : avatar.state === 'thinking'
        ? 'Pensando…'
        : '';

  // ---------- tela ----------

  if (status.isPending)
    return (
      <div
        data-full-bleed
        className="flex h-[calc(100dvh-var(--shell-header-h)-var(--shell-top-offset))] items-center justify-center"
      >
        <div className="w-64">
          <Skeleton height={40} />
        </div>
      </div>
    );
  if (!feature.visible) {
    return (
      <div className="py-10">
        <h1 className="sr-only">Captain</h1>
        <EmptyState
          title="O Captain não está ativo neste escritório"
          description="O Captain responde perguntas sobre processos, prazos, publicações e clientes, calcula prazos e redige minutas. Quem administra o escritório liga em Configurações › Captain."
          action={
            perms.can('admin.access') ? (
              <Button asChild>
                <Link to="/app/config/captain">Abrir as configurações do Captain</Link>
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  const groups = groupChats(chats.data ?? []);
  const first = me.user.name.trim().split(/\s+/)[0] ?? '';
  const loadingChat = !!chatId && thread.messages.length === 0 && detail.isPending;
  const missing =
    !!chatId &&
    detail.error instanceof ApiError &&
    detail.error.status === 404 &&
    thread.messages.length === 0;
  const title =
    thread.chat?.title ??
    (chatId ? (chats.data?.find((c) => c.id === chatId)?.title ?? '') : 'Nova conversa');
  const lastIndex = thread.messages.length - 1;
  const suggestions = SUGGESTED.map((id) => skills.find((s) => s.id === id)).filter(
    (s): s is ChatSkill => !!s,
  );

  const composerProps = {
    skills,
    mentionTypes,
    usable: feature.usable,
    unusableReason: feature.reason,
    busy,
    onSubmit: send,
    onStop: stop,
    onNewChat: thread.messages.length ? newChat : undefined,
  };
  const onPageKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (showHistory) setShowHistory(false);
    else if (busy) stop();
  };

  return (
    // Escape fecha o histórico ou para a resposta em qualquer ponto da página (o composer, os menus e o renomear
    // tratam o deles antes).
    <div
      data-full-bleed
      onKeyDown={onPageKeyDown}
      className="relative flex h-[calc(100dvh-var(--shell-header-h)-var(--shell-top-offset))] min-h-[480px] w-full flex-col overflow-hidden"
    >
      <p className="sr-only" role="status">
        {announce}
      </p>
      {/* `min-h-0`: sem ele o flex não deixa a coluna encolher abaixo do conteúdo, a lista de mensagens cresce em vez
          de rolar e o composer sai da área visível (corrigido em 09/12/2026). */}
      <section className="relative flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Conversa">
        {/* O cabeçalho do painel do Copilot no Chatwoot: o nome com o selo «Beta» à esquerda e, à direita, o histórico
            e o novo chat (`SidebarActionsHeader` + `copilotButtons` em `Copilot.vue`). O menu da conversa aberta fica
            junto, porque é por ele que se renomeia e exclui. */}
        <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-3">
          <h1 className="m-0 flex min-w-0 flex-1 items-center gap-2 px-1 text-base font-medium">
            <CaptainMark size={18} />
            <span className="captain-text">Captain</span>
            <Badge tone="info">Beta</Badge>
            {!showHistory && title && (
              <>
                <span aria-hidden className="h-3.5 w-px shrink-0 bg-border" />
                {thread.chat && renaming?.at === 'header' && renaming.id === thread.chat.id ? (
                  // Renomear pelo menu da conversa: o campo fica no lugar do título, aqui no cabeçalho.
                  <span className="min-w-0 flex-1">
                    <RenameInput
                      initial={thread.chat.title}
                      onCancel={() => setRenaming(null)}
                      onSave={(value) => {
                        setRenaming(null);
                        if (thread.chat && value !== thread.chat.title)
                          void updateChat(thread.chat, { title: value });
                      }}
                    />
                  </span>
                ) : (
                  <span className="min-w-0 truncate text-sm font-normal text-muted-foreground">{title}</span>
                )}
              </>
            )}
          </h1>
          <IconButton
            size="icon-sm"
            label={showHistory ? 'Voltar para a conversa' : 'Conversas guardadas'}
            aria-pressed={showHistory}
            onClick={() => setShowHistory((open) => !open)}
          >
            <Icon name={showHistory ? 'times' : 'history'} size="md" aria-hidden />
          </IconButton>
          <IconButton size="icon-sm" label="Novo chat" onClick={newChat}>
            <Icon name="pen-to-square" size="md" aria-hidden />
          </IconButton>
          {thread.chat && !showHistory && (
            <Dropdown
              align="end"
              trigger={(p) => (
                <IconButton {...p} size="icon-sm" label="Opções da conversa">
                  <Icon name="ellipsis-h" size="md" aria-hidden />
                </IconButton>
              )}
              items={chatMenu(thread.chat, 'header')}
            />
          )}
        </header>

        {!feature.usable && feature.reason && (
          <Banner tone="warning" className="m-3 mb-0" title="O Captain não pode responder agora">
            {feature.reason}
          </Banner>
        )}

        {showHistory ? (
          <HistoryView
            ref={history}
            chats={chats}
            groups={groups}
            search={search}
            chatId={chatId}
            renaming={renaming}
            onSearch={setSearch}
            onNewChat={newChat}
            onOpen={() => setShowHistory(false)}
            onRename={setRenaming}
            onSaveTitle={(chat, value) => {
              setRenaming(null);
              if (value !== chat.title) void updateChat(chat, { title: value });
            }}
            menu={(chat) => chatMenu(chat, 'list')}
          />
        ) : empty ? (
          // A saudação do Copilot do Chatwoot (`CopilotEmptyState.vue`): o rosto no alto, com o título e a explicação
          // centrados embaixo dele, e as sugestões empurradas para junto do composer.
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-6">
            <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-4 py-4 text-center motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
              <CaptainFace
                size={96}
                state={avatar.state}
                label={`Captain, ${avatar.state}`}
                entrance
                onPoke={avatar.poke}
              />
              <div className="flex flex-col gap-1">
                <h2 className="m-0 text-base leading-8 font-medium">
                  Comece a usar o Captain{first ? `, ${first}` : ''}
                </h2>
                <p className="m-0 text-sm leading-6 text-muted-foreground">
                  Precisa de um resumo do processo, quer conferir os prazos da semana ou redigir uma minuta? O
                  Captain está aqui para adiantar o seu trabalho.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-5 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
              {loadingChat &&
                [0, 1].map((n) => (
                  <div key={n} className="flex flex-col gap-3">
                    <div className="ml-auto w-2/3">
                      <Skeleton height={36} />
                    </div>
                    <Skeleton height={80} />
                  </div>
                ))}
              {missing && (
                <EmptyState
                  compact
                  title="Conversa não encontrada"
                  description="Ela pode ter sido excluída. As conversas com o Captain são só de quem as começou."
                  action={<Button onClick={newChat}>Começar uma conversa</Button>}
                />
              )}
              {!missing &&
                detail.error &&
                !(detail.error instanceof ApiError && detail.error.status === 404) &&
                thread.messages.length === 0 && (
                  <Banner
                    tone="danger"
                    title="Não foi possível abrir a conversa."
                    action={
                      <Button size="sm" variant="outline" onClick={() => void detail.refetch()}>
                        Tentar de novo
                      </Button>
                    }
                  >
                    {errorMessage(detail.error)}
                  </Banner>
                )}
              {thread.messages.map((message, n) =>
                message.role === 'USER' ? (
                  <UserMessage key={message.id} message={message} skills={skills} />
                ) : (
                  <AssistantMessage
                    key={message.id}
                    message={message}
                    last={n === lastIndex}
                    onRegenerate={!busy && feature.usable ? regenerate : undefined}
                  />
                ),
              )}
            </div>
          </div>
        )}
        {showJump && !empty && !showHistory && (
          <IconButton
            size="icon-sm"
            variant="outline"
            label="Ir para o fim da conversa"
            className="absolute bottom-28 left-1/2 z-10 -translate-x-1/2 rounded-full bg-card shadow-md"
            onClick={jump}
          >
            <Icon name="arrow-down" size="sm" aria-hidden />
          </IconButton>
        )}
        {!missing && !showHistory && (
          <div
            ref={dock}
            className={cn(
              'relative mx-auto w-full shrink-0 px-4 pb-2.5',
              empty ? 'max-w-2xl' : 'max-w-3xl',
            )}
          >
            {!empty && (
              // A partir de 1280 px o Captain sai da coluna do texto e fica na faixa livre à esquerda, na altura do
              // composer: a conversa usa todo o espaço até ele (09/12/2026). Em telas estreitas, onde não há essa
              // faixa, ele continua numa linha acima do composer, com a frase ao lado.
              <div className="mb-2 flex items-center gap-3 px-1 xl:absolute xl:right-full xl:bottom-16 xl:mb-0 xl:w-28 xl:flex-col xl:items-center xl:gap-1 xl:px-0 2xl:w-40">
                <CaptainFace
                  size={64}
                  state={avatar.state}
                  label={`Captain, ${avatar.state}`}
                  onPoke={avatar.poke}
                />
                <span
                  role="status"
                  className="min-w-0 truncate text-sm text-muted-foreground xl:overflow-visible xl:text-center xl:whitespace-normal"
                >
                  {avatarStatus}
                </span>
              </div>
            )}
            <Suggestions skills={suggestions} show={empty && feature.usable} onPick={suggest} />
            <Composer ref={composer} hero={empty} autoFocus onTypingChange={setTyping} {...composerProps} />
            {!empty && (
              <p className="m-0 mt-1.5 text-center text-[11px] text-muted-foreground">
                O Captain pode errar. Confira prazos, datas e dados importantes antes de usar.
              </p>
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
function Suggestions({
  skills,
  show,
  onPick,
}: {
  skills: ChatSkill[];
  show: boolean;
  onPick: (skill: ChatSkill) => void;
}) {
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
        {/* Pílulas como as do Chatwoot (`CopilotPromptPills.vue`): fundo suave, sem borda e sem ícone, alinhadas à
            esquerda e quebrando em duas linhas quando a sugestão é longa. O respiro de 4 px deixa o anel de foco
            aparecer inteiro dentro do recorte. */}
        <ul aria-label="Sugestões" className="m-0 flex list-none flex-wrap gap-2 p-1">
          {skills.map((skill) => (
            <li key={skill.id}>
              <button
                type="button"
                title={skill.description}
                onClick={() => onPick(skill)}
                className="inline-flex min-h-8 items-center rounded-full bg-muted px-3 py-1.5 text-start text-sm text-muted-foreground transition-colors hover:bg-action-hover hover:text-foreground"
              >
                {skill.label}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function RenameInput({
  initial,
  onSave,
  onCancel,
}: {
  initial: string;
  onSave: (value: string) => void;
  onCancel: () => void;
}) {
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
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(true);
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          finish(false);
        }
      }}
      className="h-9 w-full rounded-md border border-(--captain-line) bg-background px-2 text-sm outline-none focus:shadow-[0_0_0_3px_var(--captain-glow)]"
    />
  );
}

/**
 * As conversas guardadas, no lugar da conversa — é assim que o painel do Copilot do Chatwoot mostra o histórico
 * (`Copilot.vue`, `showHistory`): um título, o atalho para começar outra, e a lista. A busca, os grupos por data e o
 * menu de cada conversa são do Orvya e continuam aqui.
 */
const HistoryView = forwardRef<
  HTMLDivElement,
  {
    chats: ReturnType<typeof useChats>;
    groups: { label: string; chats: ChatSummary[] }[];
    search: string;
    chatId: string | undefined;
    renaming: { id: string; at: 'list' | 'header' } | null;
    onSearch: (value: string) => void;
    onNewChat: () => void;
    onOpen: () => void;
    onRename: (value: { id: string; at: 'list' | 'header' } | null) => void;
    onSaveTitle: (chat: ChatSummary, value: string) => void;
    menu: (chat: ChatSummary) => MenuItem[];
  }
>(function HistoryView(
  { chats, groups, search, chatId, renaming, onSearch, onNewChat, onOpen, onRename, onSaveTitle, menu },
  ref,
) {
  return (
    <div ref={ref} className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
      <div className="mx-auto w-full max-w-3xl">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="m-0 text-sm font-medium">Conversas guardadas</h2>
          <button
            type="button"
            data-new-chat
            onClick={onNewChat}
            className="captain-link rounded-full border-0 bg-transparent px-2 py-1 text-xs"
          >
            Novo chat
          </button>
        </div>
        <SearchBox
          value={search}
          onCommit={onSearch}
          commitDelay={250}
          inputLabel="Buscar nas conversas"
          placeholder="Buscar nas conversas…"
          className="mb-3 w-full [&_[data-slot=input-group]]:rounded-full"
        />
        {chats.isPending && <Skeleton height={32} count={5} />}
        {chats.error && <p className="m-0 px-1 text-sm text-destructive">{errorMessage(chats.error)}</p>}
        {chats.data && !chats.data.length && (
          <p className="m-0 px-1 py-4 text-sm text-muted-foreground">
            {search
              ? `Nenhuma conversa com “${search}”.`
              : 'Suas conversas com o Captain aparecem aqui. Só você as vê.'}
          </p>
        )}
        <nav aria-label="Histórico de conversas">
          {groups.map((group) => (
            <section key={group.label} aria-label={group.label} className="mt-4 first:mt-0">
              <h3 className="m-0 px-3 pb-1.5 text-sm font-normal text-muted-foreground">{group.label}</h3>
              <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                {group.chats.map((chat) => (
                  <li key={chat.id} className="group/chat relative">
                    {renaming?.at === 'list' && renaming.id === chat.id ? (
                      <RenameInput
                        initial={chat.title}
                        onCancel={() => onRename(null)}
                        onSave={(value) => onSaveTitle(chat, value)}
                      />
                    ) : (
                      <>
                        <NavLink
                          to={`/app/captain/${chat.id}`}
                          onClick={onOpen}
                          className={cn(
                            'flex items-center gap-2 rounded-lg py-2 pr-9 pl-3 text-sm text-foreground no-underline transition-colors hover:bg-action-hover',
                            chat.id === chatId && 'bg-accent font-medium text-accent-foreground',
                          )}
                        >
                          <span className="min-w-0 flex-1 truncate">{chat.title}</span>
                          {chat.pinned && (
                            <Icon
                              name="pin"
                              size="xs"
                              aria-label="Fixada"
                              className="shrink-0 text-muted-foreground transition-opacity group-hover/chat:opacity-0"
                            />
                          )}
                        </NavLink>
                        <span className="absolute top-1/2 right-1 -translate-y-1/2 opacity-0 transition-opacity group-hover/chat:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 max-md:opacity-100">
                          <Dropdown
                            align="end"
                            trigger={(p) => (
                              <IconButton
                                {...p}
                                size="icon-xs"
                                variant="ghost"
                                label={`Opções da conversa ${chat.title}`}
                              >
                                <Icon name="ellipsis-h" size="sm" aria-hidden />
                              </IconButton>
                            )}
                            items={menu(chat)}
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
    </div>
  );
});
