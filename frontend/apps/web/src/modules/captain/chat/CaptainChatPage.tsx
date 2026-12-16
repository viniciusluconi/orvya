import {
  Fragment,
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
  IconSetProvider,
  type IconSet,
  Popover,
  SearchBox,
  Skeleton,
  Tooltip,
  isAbortError,
  useConfirm,
  useToast,
  type MenuItem,
} from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ApiError, api, errorMessage } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
  type ConversationContext,
} from '@/components/ai-elements/conversation';
import { Suggestion, Suggestions as SuggestionRow } from '@/components/ai-elements/suggestion';
import { CaptainEmblem, CaptainMark } from '@/modules/captain/icons';
import { CAPTAIN_CONFIG_SECTIONS, captainConfigHref } from '@/modules/captain/configLinks';
import { STATUS_KEY, formatCredits, useCaptainFeature, useCaptainStatus, type CaptainCredits } from '../api';
import type { CaptainChatPrefill } from '../CaptainChatButton';
import {
  CHAT_KEYS,
  MENTION_META,
  streamChat,
  streamDecision,
  useChat,
  useChatConfig,
  useChats,
  type ChatMessage,
  type ChatSkill,
  type ChatSummary,
  type MentionType,
  type SendBody,
  type StreamHandlers,
} from './api';
import { Composer, type ComposerHandle, type ComposerSubmit } from './Composer';
import { attachmentBody } from './attachments';
import { AssistantMessage, UserMessage } from './MessageView';
import { WRITING, advance, dayLabel, phaseOf, startProgress, type Progress } from './progress';
import { CAPTAIN_SYMBOLS, CAPTAIN_SYMBOL_VIEWBOX } from './symbols';

/** Os ícones do chat no Material Symbols, peso 600 (symbols.ts); os que faltam lá seguem o catálogo do app. */
const CHAT_ICONS: IconSet = { viewBox: CAPTAIN_SYMBOL_VIEWBOX, paths: CAPTAIN_SYMBOLS };

/** Mensagens do Captain montadas na tela (ainda chegando, ou interrompidas antes de o servidor mandar a versão gravada). */
const LOCAL_ASSISTANT = 'captain-local-';
/**
 * Coluna do chat: avisos, conversa e composer com a mesma largura (3/4 da área menos 120 px, nunca menos que os
 * 768 px de antes; no celular, a largura toda) e o mesmo respiro lateral.
 */
const CHAT_COLUMN = 'mx-auto w-[max(calc(60%_-_120px),min(100%,40rem))] px-4';

type RunRequest =
  | { kind: 'send'; body: SendBody }
  | { kind: 'decide'; messageId: string; decisions: { callId: string; approved: boolean }[] };

/** Cartões de confirmação ainda sem resposta passam a "sem confirmação" (a pessoa seguiu a conversa). */
function skipApprovals(m: ChatMessage): ChatMessage {
  if (!m.parts.some((p) => p.type === 'tool' && p.approval?.state === 'requested')) return m;
  return {
    ...m,
    parts: m.parts.map((p) =>
      p.type === 'tool' && p.approval?.state === 'requested'
        ? { ...p, summary: 'Não confirmada', approval: { ...p.approval, state: 'skipped' } }
        : p,
    ),
  };
}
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
  /** Etapas da resposta em curso (progress.ts), mostradas no fim dela com o tempo de cada uma. */
  const progressRef = useRef<Progress | null>(null);
  const [progress, setProgressState] = useState<Progress | null>(null);
  const setProgress = useCallback((next: Progress | null) => {
    progressRef.current = next;
    setProgressState(next);
  }, []);
  const step = useCallback(
    (label: string) => {
      const current = progressRef.current;
      if (!current) return;
      const next = advance(current, label);
      if (next !== current) setProgress(next);
    },
    [setProgress],
  );

  // Como no painel do Copilot do Chatwoot, o histórico não fica sempre à vista: ele toma o lugar da conversa quando a
  // pessoa pede, e sai assim que ela abre uma conversa (`components-next/copilot/Copilot.vue`).
  const [showHistory, setShowHistory] = useState(false);
  const historyButton = useRef<HTMLButtonElement>(null);
  // Balão que apresenta o botão do histórico ao abrir o chat: aparece por 5 s e some sozinho (com 700 ms de saída).
  const [historyHint, setHistoryHint] = useState<'on' | 'leaving' | 'off'>('on');
  useEffect(() => {
    const leave = setTimeout(() => setHistoryHint('leaving'), 5000);
    const off = setTimeout(() => setHistoryHint('off'), 5700);
    return () => {
      clearTimeout(leave);
      clearTimeout(off);
    };
  }, []);
  /** Termo da busca nas conversas guardadas; o campo mora dentro do histórico. */
  const [search, setSearch] = useState('');
  /** Conversa sendo renomeada e onde (na lista ou no cabeçalho): um campo só, para o foco não pular entre dois. */
  const [renaming, setRenaming] = useState<{ id: string; at: 'list' | 'header' } | null>(null);
  const chats = useChats(search);

  // A conversa acompanha o fim enquanto a resposta chega e para quando a pessoa sobe para ler (Conversation do AI
  // Elements); `view` recomeça a rolagem a cada troca de conversa.
  const conversation = useRef<ConversationContext>(null);
  const [view, setView] = useState(0);

  const skills = useMemo(() => config.data?.skills ?? [], [config.data]);
  /** Conversa nova, ainda sem mensagens: saudação, sugestões e o composer no centro da tela. */
  const empty = !chatId && thread.messages.length === 0;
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
    setView((v) => v + 1);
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

  /**
   * Manda a pergunta (`send`) ou a resposta da pessoa aos cartões de confirmação de uma resposta (`decide`) e lê o que
   * o Captain responde. Na decisão, a mesma resposta continua: as partes já na tela mantêm a posição.
   */
  const run = async (request: RunRequest, optimistic: ChatMessage | null, restore?: ComposerSubmit) => {
    stop();
    const controller = new AbortController();
    stream.current = controller;
    toolIndex.current = new Map();
    pendingText.current = '';
    void conversation.current?.scrollToBottom();
    setBusy(true);
    setAnnounce('O Captain está respondendo…');
    setProgress(
      startProgress(
        request.kind === 'send'
          ? 'Entendendo o pedido'
          : request.decisions.some((d) => d.approved)
            ? 'Gravando o que você autorizou'
            : 'Retomando a resposta',
      ),
    );
    const body = request.kind === 'send' ? request.body : null;
    const previous =
      request.kind === 'decide'
        ? threadRef.current.messages.find((m) => m.id === request.messageId)
        : undefined;
    if (request.kind === 'decide') {
      if (!previous) {
        stream.current = null;
        setBusy(false);
        setProgress(null);
        return;
      }
      streamingId.current = previous.id;
      previous.parts.forEach((_, i) => toolIndex.current.set(i, i));
      patchAssistant((m) => ({ ...m, status: 'STREAMING', error: null }));
    } else {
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
      // Seguir a conversa descarta as confirmações sem resposta (o servidor faz o mesmo): nada delas é gravado.
      setThread((t) => ({
        ...t,
        messages: [...t.messages.map(skipApprovals), ...(optimistic ? [optimistic] : []), assistant],
      }));
    }
    let started = false;
    let finished = false;
    try {
      const handlers: StreamHandlers = {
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
                                preview: (optimistic.parts[i] as { preview?: string | null }).preview ?? null,
                              }
                            : p,
                        ),
                      }
                    : m,
                )
              : t.messages,
          }));
          if (chat && body && !body.chatId) navigate(`/app/captain/${chat.id}`, { replace: true });
          void qc.invalidateQueries({ queryKey: CHAT_KEYS.lists });
        },
        onText: (text) => {
          step(WRITING);
          pendingText.current += text;
          if (!frame.current) frame.current = requestAnimationFrame(flushText);
        },
        onTool: (e) => {
          flushText();
          step(phaseOf(e.name, e.label));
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
        onApproval: (e) => {
          flushText();
          patchAssistant((m) => {
            const at = toolIndex.current.get(e.index);
            const part = at === undefined ? undefined : m.parts[at];
            if (at === undefined || part?.type !== 'tool') return m;
            const parts = [...m.parts];
            parts[at] = { ...part, summary: e.summary, approval: e.approval };
            return { ...m, parts };
          });
        },
        onDone: ({ message, chat }) => {
          finished = true;
          flushText();
          replaceAssistant(message);
          if (chat) setThread((t) => ({ ...t, chat }));
        },
        onChat: ({ chat }) => {
          if (threadRef.current.id === chat.id) setThread((t) => ({ ...t, chat }));
          void qc.invalidateQueries({ queryKey: CHAT_KEYS.lists });
        },
        onError: ({ message, assistant: saved }) => {
          finished = true;
          flushText();
          if (saved) replaceAssistant(saved);
          else patchAssistant((m) => ({ ...m, status: 'FAILED', error: message }));
        },
      };
      if (request.kind === 'send') await streamChat(request.body, handlers, controller.signal);
      else await streamDecision(request.messageId, request.decisions, handlers, controller.signal);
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
      } else if (previous && e instanceof ApiError) {
        // A decisão não foi aceita (já respondida, expirada, Captain indisponível): a resposta volta como estava e a
        // conversa é relida, para os cartões mostrarem a situação gravada.
        patchAssistant(() => previous);
        toast.error(errorMessage(e));
        scheduleSync(0);
      } else if (!started && e instanceof ApiError) {
        // Nada começou (Captain indisponível, teto do mês, muitas perguntas seguidas): a pergunta volta para a caixa.
        setThread((t) => ({
          ...t,
          messages: t.messages.filter((m) => m.id !== streamingId.current && m.id !== optimistic?.id),
        }));
        if (restore) setRestoreValue(restore);
        toast.error(errorMessage(e));
        if (body?.regenerate) scheduleSync(0);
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
      if (!stream.current) setProgress(null);
      if (!stream.current) setAnnounce(finished ? 'Resposta do Captain pronta.' : '');
      void qc.invalidateQueries({ queryKey: CHAT_KEYS.lists });
      // O saldo de créditos do cabeçalho muda a cada resposta.
      void qc.invalidateQueries({ queryKey: STATUS_KEY });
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
        kind: 'send',
        body: {
          chatId: threadRef.current.id,
          content: value.content,
          mentions: value.mentions.map(({ type, id }) => ({ type, id })),
          skill: value.skill?.id ?? null,
          ...(attachments.length ? { attachments } : {}),
          ...(value.deep ? { deep: true } : {}),
        },
      },
      optimistic,
      value,
    );
  };

  /** A pessoa respondeu aos cartões de confirmação de uma resposta: grava o que ela autorizou e a resposta continua. */
  const decide = (messageId: string, decisions: { callId: string; approved: boolean }[]) => {
    if (busy || !decisions.length) return;
    void run({ kind: 'decide', messageId, decisions }, null);
  };

  const regenerate = () => {
    const id = threadRef.current.id;
    if (busy || !id) return;
    setThread((t) => ({
      ...t,
      messages: t.messages.at(-1)?.role === 'ASSISTANT' ? t.messages.slice(0, -1) : t.messages,
    }));
    void run({ kind: 'send', body: { chatId: id, regenerate: true } }, null);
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
    <IconSetProvider value={CHAT_ICONS}>
      <div
        data-full-bleed
        onKeyDown={onPageKeyDown}
        className="captain-chat relative flex h-[calc(100dvh-var(--shell-header-h)-var(--shell-top-offset))] min-h-[480px] w-full flex-col overflow-hidden"
      >
        <p className="sr-only" role="status">
          {announce}
        </p>
        {/* `min-h-0`: sem ele o flex não deixa a coluna encolher abaixo do conteúdo, a lista de mensagens cresce em vez
          de rolar e o composer sai da área visível (corrigido em 09/12/2026). */}
        <section className="relative flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Conversa">
          {/* Cabeçalho todo à esquerda: Captain (Beta) | buscar nas conversas, novo chat | título da conversa e o menu dela
            (é por ele que se renomeia e exclui). As conversas guardadas abrem num modal, sem tirar a conversa da tela. */}
          {/* `data-app-header`: os botões só de ícone ficam como os do cabeçalho do app, sem fundo em repouso e com o cinza
            só no hover e com o menu aberto (global.css). */}
          {/* Sem a linha de baixo: uma sombra curta separa o cabeçalho da conversa (11/12/2026). `relative z-10` e o fundo a
            deixam por cima da lista que rola; o `!` vence o `box-shadow: none` do :focus-within do global.css, que a
            apagaria ao clicar num botão do cabeçalho. */}
          <header
            data-app-header=""
            className="relative z-10 flex h-12 shrink-0 items-center gap-5 bg-background px-3 shadow-[0_1px_3px_color-mix(in_srgb,var(--foreground)_10%,transparent),0_3px_10px_color-mix(in_srgb,var(--foreground)_8%,transparent)]!"
          >
            {/* Logo, Beta e a seta formam um botão só (10/12/2026): o cinza do hover e do menu aberto cobre os três. A lista
              leva às páginas de Configurações › Captain, só para administradores, que são quem as abre. */}
            <h1 className="m-0 flex shrink-0 items-center text-base font-medium">
              {perms.can('admin.access') ? (
                <Dropdown
                  align="start"
                  trigger={(p) => (
                    <button
                      {...p}
                      type="button"
                      title="Configurações do Captain"
                      // Sem fundo no hover e com a lista aberta: o nome do Captain é que brilha (.captain-shine, captain.css).
                      className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent pr-0 pl-2 font-[inherit] text-[length:inherit] text-inherit focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
                    >
                      <CaptainMark size={18} />
                      <span className="captain-text captain-shine">Captain</span>
                      {/* Selo de 18 px, 6 px de respiro lateral e a entrelinha mínima, com o texto aparado na altura das
                        maiúsculas (text-box): o "Beta" fica no meio do selo em qualquer fonte (com a entrelinha normal,
                        ele descia 1–2 px). Medidas ajustadas pelo dono no navegador (11/12/2026). */}
                      <Badge
                        tone="info"
                        className="h-[18px] min-h-[18px] px-1.5 py-0.5 leading-[1.4px] [text-box:trim-both_cap_alphabetic]"
                      >
                        Beta
                      </Badge>
                      <Icon name="angle-down" className="size-3.5 text-primary" aria-hidden />
                      <span className="sr-only">Configurações do Captain</span>
                    </button>
                  )}
                  items={CAPTAIN_CONFIG_SECTIONS.map((item) => ({
                    label: item.label,
                    icon: <Icon name={item.icon} size="sm" aria-hidden />,
                    onClick: () => navigate(captainConfigHref(item.key)),
                  }))}
                />
              ) : (
                <span className="inline-flex items-center gap-2 px-1">
                  <CaptainMark size={18} />
                  <span className="captain-text">Captain</span>
                  <Badge
                    tone="info"
                    className="h-[18px] min-h-[18px] px-1.5 py-0.5 leading-[1.4px] [text-box:trim-both_cap_alphabetic]"
                  >
                    Beta
                  </Badge>
                </span>
              )}
            </h1>
            <div className="flex shrink-0 items-center gap-1">
              {/* "+ Novo chat" como link de texto, sem desenho de botão (11/12/2026): o azul dos links do app, sublinhado
                no hover e no foco. A busca nas conversas saiu daqui: fica na lista do botão flutuante, abaixo do logo. */}
              <button
                type="button"
                onClick={newChat}
                className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 px-1 text-sm leading-[1.4em]! text-primary-text hover:text-primary-text-hover hover:underline focus-visible:underline"
              >
                <Icon name="plus" className="size-3.5" aria-hidden />
                Novo chat
              </button>
            </div>
            {title && (
              <>
                <span aria-hidden className="mr-1.5 h-5 w-px shrink-0 bg-border" />
                {thread.chat && renaming?.at === 'header' && renaming.id === thread.chat.id ? (
                  // Renomear (pelo lápis ao lado do título ou pelo menu da conversa): a edição é no próprio texto do título,
                  // com a mesma letra e só um sublinhado indicando o campo.
                  <RenameInput
                    initial={thread.chat.title}
                    onCancel={() => setRenaming(null)}
                    onSave={(value) => {
                      setRenaming(null);
                      if (thread.chat && value !== thread.chat.title)
                        void updateChat(thread.chat, { title: value });
                    }}
                    className="h-7 max-w-md min-w-24 rounded-none border-0 border-b border-primary bg-transparent px-0 text-sm font-medium text-foreground outline-none [field-sizing:content]"
                  />
                ) : (
                  <>
                    <p className="m-0 min-w-0 truncate text-sm font-medium text-foreground">{title}</p>
                    {thread.chat && (
                      <button
                        type="button"
                        aria-label="Renomear conversa"
                        title="Renomear conversa"
                        onClick={() => thread.chat && setRenaming({ id: thread.chat.id, at: 'header' })}
                        className="-ml-1.5 inline-flex size-5 shrink-0 items-center justify-center rounded-sm border-0 bg-transparent p-0 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
                      >
                        <Icon name="edit" className="size-3" aria-hidden />
                      </button>
                    )}
                  </>
                )}
              </>
            )}
            {/* O saldo de créditos e o menu da conversa aberta ficam na outra ponta do cabeçalho. */}
            <div className="ml-auto flex shrink-0 items-center gap-1">
              {status.data?.credits && <CreditsBadge credits={status.data.credits} />}
              {thread.chat && (
                <Dropdown
                  align="end"
                  trigger={(p) => (
                    <IconButton {...p} size="icon-sm" variant="ghost" label="Opções da conversa">
                      <Icon name="ellipsis-h" size="md" aria-hidden />
                    </IconButton>
                  )}
                  items={chatMenu(thread.chat, 'header')}
                />
              )}
            </div>
          </header>

          {/* Histórico de conversas (11/12/2026, no lugar da lupa do cabeçalho e do modal): botão flutuante logo abaixo do
            logo do Captain, por cima da conversa, que abre a lista suspensa com a busca e as conversas do usuário. */}
          <Tooltip content="Histórico de conversas" side="right" sideOffset={6}>
            <button
              ref={historyButton}
              type="button"
              aria-label="Histórico de conversas"
              aria-haspopup="dialog"
              aria-expanded={showHistory}
              onClick={() => setShowHistory((v) => !v)}
              className={cn(
                'absolute top-[calc(3rem+28px)] left-7 z-20 inline-flex size-11 cursor-pointer items-center justify-center rounded-full border border-border bg-background p-0 text-foreground transition-colors hover:bg-action-hover',
                'shadow-[0_1px_3px_color-mix(in_srgb,var(--foreground)_10%,transparent),0_3px_10px_color-mix(in_srgb,var(--foreground)_8%,transparent)]!',
                showHistory && 'bg-action-hover',
              )}
            >
              <Icon name="chart-no-axes-gantt" size="lg" aria-hidden />
            </button>
          </Tooltip>
          {/* Balão informativo do botão do histórico, à direita dele: fundo branco, borda fina, sombra e a seta. Entra em
            500 ms e sai em 700 ms, sempre suave; some antes se a lista for aberta. */}
          {historyHint !== 'off' && !showHistory && (
            <div
              role="status"
              className={cn(
                'pointer-events-none absolute top-[calc(3rem+50px)] left-[86px] z-20 w-max max-w-xs -translate-y-1/2 rounded-lg border border-border bg-background px-3 py-2 text-[13px] leading-snug text-foreground',
                // Sombra por filtro (drop-shadow), e não box-shadow: assim ela contorna também a seta.
                '[filter:drop-shadow(0_2px_4px_color-mix(in_srgb,var(--foreground)_10%,transparent))_drop-shadow(0_8px_20px_color-mix(in_srgb,var(--foreground)_12%,transparent))]',
                'animate-in fade-in-0 slide-in-from-left-2 [animation-duration:500ms] [animation-timing-function:cubic-bezier(0.16,1,0.3,1)]',
                'transition-[opacity,translate] duration-700 ease-in-out motion-reduce:animate-none motion-reduce:transition-none',
                historyHint === 'leaving' && '-translate-x-1 opacity-0',
              )}
            >
              {/* A seta: triângulo de 8 × 16 px com a borda só nos dois lados de fora; o preenchimento cobre a borda do balão
                na base, e a seta sai dele sem emenda. A ponta fica a 6 px do botão. */}
              <svg
                aria-hidden
                width="8"
                height="16"
                viewBox="0 0 8 16"
                className="absolute top-1/2 -left-2 -translate-y-1/2 overflow-visible fill-background stroke-border"
              >
                <path d="M8 0.5 L0.5 8 L8 15.5" strokeWidth="1" strokeLinejoin="round" />
              </svg>
              Aqui você pode acessar seu histórico de conversas com o Captain
            </div>
          )}
          <Popover
            anchor={historyButton}
            open={showHistory}
            onClose={() => setShowHistory(false)}
            align="start"
            sideOffset={8}
            // Sem `trapFocus`: a trava devolvia o foco à lista quando ele ia para o menu "⋯" de uma conversa (que abre
            // fora dela, num portal), e o menu fechava no mesmo instante. Esc, clique fora e Tab seguem com o Popover.
            role="dialog"
            label="Histórico de conversas"
            className="max-h-[min(70vh,560px)] w-80 overflow-y-auto p-2"
          >
            <HistoryView
              chats={chats}
              groups={groups}
              search={search}
              chatId={chatId}
              renaming={renaming}
              onSearch={setSearch}
              onOpen={() => setShowHistory(false)}
              onRename={setRenaming}
              onSaveTitle={(chat, value) => {
                setRenaming(null);
                if (value !== chat.title) void updateChat(chat, { title: value });
              }}
              menu={(chat) => chatMenu(chat, 'list')}
            />
          </Popover>

          {/* Avisos na mesma coluna da conversa e do composer (largura e respiro do ConversationContent). */}
          {!feature.usable && feature.reason && (
            <div className={`${CHAT_COLUMN} pt-3`}>
              <Banner tone="warning" title="O Captain não pode responder agora">
                {feature.reason}
              </Banner>
            </div>
          )}

          {feature.usable && status.data?.credits?.low && (
            <div className={`${CHAT_COLUMN} pt-3`}>
              <Banner tone="warning">
                Restam {formatCredits(status.data.credits.left)} dos{' '}
                {formatCredits(status.data.credits.total)} créditos do Captain neste mês. Quando acabarem, ele
                volta a responder no dia 1º.
              </Banner>
            </div>
          )}

          {empty ? (
            // A conversa vazia (ConversationEmptyState do AI Elements): a marca do Captain com o título e a explicação no
            // meio da área, e as sugestões junto do composer.
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-6">
              <ConversationEmptyState className="mx-auto max-w-[40rem] gap-4 py-4 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
                <CaptainEmblem size={56} />
                <div className="flex flex-col gap-1">
                  <h2 className="m-0 text-base leading-8 font-medium">
                    Comece a usar o Captain{first ? `, ${first}` : ''}
                  </h2>
                  <p className="m-0 text-sm leading-6 text-muted-foreground">
                    Precisa de um resumo do processo, quer conferir os prazos da semana ou redigir uma minuta?
                    O Captain está aqui para adiantar o seu trabalho.
                  </p>
                </div>
              </ConversationEmptyState>
            </div>
          ) : (
            <Conversation
              key={`${view}${loadingChat ? '-carregando' : ''}`}
              contextRef={conversation}
              initial="instant"
              className="min-h-0"
            >
              {/* A conversa e o composer ocupam 3/4 da área do chat menos 120 px (10/12/2026; antes, até 768 px), sem ficar
                mais estreitos que os 768 px de antes; no celular, a largura toda. */}
              <ConversationContent
                className={`${CHAT_COLUMN} gap-6 py-5 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300`}
              >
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
                {thread.messages.map((message, n) => {
                  // Separador de dia (Hoje, Ontem, 8 de dezembro) antes da primeira fala de cada dia.
                  const day = dayLabel(message.createdAt);
                  const previousDay = n > 0 ? dayLabel(thread.messages[n - 1].createdAt) : null;
                  const live = message.status === 'STREAMING';
                  return (
                    <Fragment key={message.id}>
                      {day && day !== previousDay && (
                        <div role="separator" aria-label={day} className="captain-day">
                          {day}
                        </div>
                      )}
                      {message.role === 'USER' ? (
                        <UserMessage message={message} skills={skills} />
                      ) : (
                        <AssistantMessage
                          message={message}
                          last={n === lastIndex}
                          progress={live ? progress : null}
                          onStop={live ? stop : undefined}
                          onRegenerate={!busy && feature.usable ? regenerate : undefined}
                          onDecide={!busy && feature.usable ? (d) => decide(message.id, d) : undefined}
                        />
                      )}
                    </Fragment>
                  );
                })}
              </ConversationContent>
              {/* Só a seta, como a do enviar do Composer: sem fundo, borda nem sombra, em cinza meio transparente que
                  escurece ao passar o mouse (10/12/2026, a pedido do dono). O nome segue no aria-label do botão.
                  `no-fill` tira o cinza que o global.css dá a todo botão só de ícone (com !important). */}
              <ConversationScrollButton
                variant="ghost"
                className="no-fill z-10 border-0 bg-transparent text-muted-foreground/60 shadow-none hover:bg-transparent hover:text-foreground/80 dark:hover:bg-transparent"
              >
                <Icon name="arrow-down" className="size-5" />
              </ConversationScrollButton>
            </Conversation>
          )}
          {!missing && (
            <div ref={dock} className={`${CHAT_COLUMN} relative shrink-0 pb-2.5`}>
              <Suggestions skills={suggestions} show={empty && feature.usable} onPick={suggest} />
              <Composer ref={composer} hero={empty} autoFocus {...composerProps} />
              {!empty && (
                <p className="m-0 mt-1.5 text-center text-[11px] text-muted-foreground">
                  O Captain pode errar. Confira prazos, datas e dados importantes antes de usar.
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </IconSetProvider>
  );
}

/**
 * Saldo de créditos do mês no cabeçalho do chat: no roxo do Captain (o mesmo selo do botão Análise profunda ligado), em
 * amarelo a partir de 20% e em vermelho quando acabou. A dica
 * mostra o total e quanto já foi usado, no Tooltip do app.
 */
function CreditsBadge({ credits }: { credits: CaptainCredits }) {
  const left = formatCredits(credits.left);
  return (
    <Tooltip
      content={`Créditos do Captain neste mês: ${formatCredits(credits.used)} usados de ${formatCredits(credits.total)}.`}
      side="bottom"
    >
      <span
        className={cn(
          'inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap tabular-nums',
          credits.blocked
            ? 'border-danger/40 bg-danger/10 text-danger'
            : credits.low
              ? 'border-warning/30 bg-warning/10 text-warning-soft-foreground dark:text-warning'
              : 'captain-chip',
        )}
      >
        {/* A marca do Captain na cor do texto do selo, como o ícone do botão Análise profunda. */}
        <CaptainMark size={14} className="" />
        {credits.blocked
          ? 'Sem créditos'
          : `${left} ${left === '1' ? 'crédito restante' : 'créditos restantes'}`}
      </span>
    </Tooltip>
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
        {/* As sugestões do AI Elements: pílulas que quebram linha, centralizadas sobre o composer. O respiro de 4 px
            deixa o anel de foco aparecer inteiro dentro do recorte. */}
        <SuggestionRow role="list" aria-label="Sugestões" className="p-1">
          {skills.map((skill) => (
            <div key={skill.id} role="listitem">
              <Tooltip content={skill.description}>
                <Suggestion suggestion={skill.label} onClick={() => onPick(skill)} />
              </Tooltip>
            </div>
          ))}
        </SuggestionRow>
      </div>
    </div>
  );
}

function RenameInput({
  initial,
  onSave,
  onCancel,
  className,
}: {
  initial: string;
  onSave: (value: string) => void;
  onCancel: () => void;
  /** Aparência do campo; o padrão é o campo com borda da lista de conversas. */
  className?: string;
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
      className={
        className ??
        'h-9 w-full rounded-md border border-(--captain-line) bg-background px-2 text-sm outline-none focus:shadow-[0_0_0_3px_var(--captain-glow)]'
      }
    />
  );
}

/**
 * As conversas guardadas, dentro do modal do botão de busca do cabeçalho (o título e o atalho Novo chat ficam no
 * cabeçalho do modal): a busca, os grupos por data e o menu de cada conversa.
 */
function HistoryView({
  chats,
  groups,
  search,
  chatId,
  renaming,
  onSearch,
  onOpen,
  onRename,
  onSaveTitle,
  menu,
}: {
  chats: ReturnType<typeof useChats>;
  groups: { label: string; chats: ChatSummary[] }[];
  search: string;
  chatId: string | undefined;
  renaming: { id: string; at: 'list' | 'header' } | null;
  onSearch: (value: string) => void;
  onOpen: () => void;
  onRename: (value: { id: string; at: 'list' | 'header' } | null) => void;
  onSaveTitle: (chat: ChatSummary, value: string) => void;
  menu: (chat: ChatSummary) => MenuItem[];
}) {
  return (
    <div>
      <SearchBox
        value={search}
        onCommit={onSearch}
        commitDelay={250}
        inputLabel="Buscar nas conversas"
        placeholder="Pesquise no seu histórico"
        className="mb-3 w-full"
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
  );
}
