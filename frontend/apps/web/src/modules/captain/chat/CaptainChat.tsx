import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router-dom';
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
  ConversationScrollButton,
  type ConversationContext,
} from '@/components/ai-elements/conversation';
import { CaptainMark } from '@/modules/captain/icons';
import { CAPTAIN_CONFIG_SECTIONS, captainConfigHref } from '@/modules/captain/configLinks';
import { STATUS_KEY, formatCredits, useCaptainFeature, useCaptainStatus, type CaptainCredits } from '../api';
import type { CaptainMode, CaptainRequest, CaptainRequestEnvelope } from '../assistant/CaptainAssistant';
import { usePageSuggestions } from '../assistant/suggestions';
import type { PageContext } from '../assistant/pageContext';
import { Glyph, GradientMark, type BreezeGlyphName } from '../assistant/glyphs';
import { setPillHidden, usePillHidden } from '../assistant/pillPrefs';
import { NavResizer, readNavWidth } from './NavResizer';
import { ConversationItem, PinnedMark, TitleTip } from './ConversationRow';
import {
  CHAT_KEYS,
  MENTION_META,
  streamChat,
  streamDecision,
  useChat,
  useChatConfig,
  useChats,
  type ChatMention,
  type ChatMessage,
  type ChatSkill,
  type ChatSummary,
  type MentionType,
  type SendBody,
  type StreamHandlers,
} from './api';
import { Composer, mentionIcon, skillIcon, type ComposerHandle, type ComposerSubmit } from './Composer';
import { attachmentBody } from './attachments';
import { AssistantMessage, UserMessage } from './MessageView';
import { WRITING, advance, dayLabel, phaseOf, startProgress, type Progress } from './progress';
import { CAPTAIN_SYMBOLS, CAPTAIN_SYMBOL_VIEWBOX } from './symbols';

/** Os ícones do chat no Material Symbols, peso 600 (symbols.ts); os que faltam lá seguem o catálogo do app. */
const CHAT_ICONS: IconSet = { viewBox: CAPTAIN_SYMBOL_VIEWBOX, paths: CAPTAIN_SYMBOLS };

/** Mensagens do Assistente montadas na tela (ainda chegando, ou interrompidas antes de o servidor mandar a versão gravada). */
const LOCAL_ASSISTANT = 'captain-local-';
/**
 * Coluna do chat: avisos, conversa e caixa com a mesma largura. No painel, a largura toda com 16 px de respiro; na tela
 * cheia, até 768 px no meio da área, como no Breeze.
 */
const PANEL_COLUMN = 'w-full px-4';
const FULL_COLUMN = 'mx-auto w-full max-w-[816px] px-6 max-md:px-4';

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
/**
 * Botões só de ícone do topo do chat no padrão do app (IconButton com o catálogo de ícones), sem fundo em repouso, no
 * hover e com o menu aberto (`no-fill`, como o copiar e refazer das respostas): o hover só escurece o ícone.
 */
const TOOL = 'no-fill text-muted-foreground hover:bg-transparent! hover:text-foreground aria-expanded:bg-transparent! aria-expanded:text-foreground';
/** Ícone de cada layout do painel, no catálogo do app. */
const LAYOUT_ICON = { side: 'sidebar', floating: 'compress', full: 'expand' } as const;

/** Blocos de ação da conversa vazia (os quatro do Breeze), com o rótulo curto e o ícone. */
const TILES: { id: string; label: string; glyph: BreezeGlyphName }[] = [
  { id: 'resumo', label: 'Resumir', glyph: 'doc' },
  { id: 'minuta', label: 'Redigir', glyph: 'write' },
  { id: 'prazo', label: 'Calcular prazo', glyph: 'calc' },
  { id: 'cliente', label: 'Panorama do cliente', glyph: 'user' },
];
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

export interface CaptainChatProps {
  mode: CaptainMode;
  chatId: string | null;
  onChatId: (id: string | null, opts?: { replace?: boolean }) => void;
  request: CaptainRequestEnvelope | null;
  onRequestDone: () => void;
  /** A página aberta na tela agora, mandada com cada mensagem; nula quando não há. */
  getPage: () => PageContext | null;
  focusKey: number;
  onMode: (mode: CaptainMode) => void;
  onClose: () => void;
}

/**
 * Chat do Assistente no formato do Breeze do HubSpot (16/12/2026): a mesma conversa na barra lateral, na janela flutuante e
 * na tela cheia (assistant/CaptainAssistant.tsx escolhe a moldura). O Assistente consulta o escritório com as permissões de
 * quem pergunta (processos, contatos, atividades, documentos, publicações e financeiro), calcula prazos no servidor e
 * propõe o que criar — prazo, tarefa, audiência, evento ou minuta —, sempre para a pessoa conferir e salvar. "@" cita um
 * item do Orvya e "/" escolhe uma habilidade.
 */
export default function CaptainChat({
  mode,
  chatId: currentChat,
  onChatId,
  request,
  onRequestDone,
  getPage,
  focusKey,
  onMode,
  onClose,
}: CaptainChatProps) {
  const chatId = currentChat ?? undefined;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  /** A barra do rodapé foi ocultada pelo ⋮ dela: o menu "Assistente ▾" a mostra de novo. */
  const pillHidden = usePillHidden();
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

  // O que ocupa o corpo do painel: a conversa, o histórico (como a lista "Chats" do Breeze) ou as habilidades.
  const [pane, setPane] = useState<'chat' | 'history' | 'skills'>('chat');
  /** Menu de conversas da tela cheia, aberto ou recolhido pelo botão do topo. */
  const [navOpen, setNavOpen] = useState(true);
  /** Largura do menu da tela cheia, ajustada arrastando a linha da direita dele. */
  const [navWidth, setNavWidth] = useState(readNavWidth);
  const [navResizing, setNavResizing] = useState(false);
  /** Itens citados na caixa, mostrados na barra cinza de cima dela. */
  const [scope, setScope] = useState<ChatMention[]>([]);
  /** Termo da busca nas conversas guardadas; o campo mora dentro do histórico. */
  const [search, setSearch] = useState('');
  /** Conversa sendo renomeada e onde (na lista ou no cabeçalho): um campo só, para o foco não pular entre dois. */
  const [renaming, setRenaming] = useState<{ id: string; at: 'list' | 'header' } | null>(null);
  const chats = useChats(search);
  const recent = useChats('');
  // Sugestões da página aberta por trás do painel (processo, contato, publicações…); nas demais, as gerais.
  const pageSuggestions = usePageSuggestions();

  // A conversa acompanha o fim enquanto a resposta chega e para quando a pessoa sobe para ler (Conversation do AI
  // Elements); `view` recomeça a rolagem a cada troca de conversa.
  const conversation = useRef<ConversationContext>(null);
  const [convKey, setConvKey] = useState(0);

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

  /** Recomeça a tela em outra conversa (ou numa nova): a resposta em curso para. */
  const resetThread = useCallback(
    (id: string | null) => {
      stop();
      pendingText.current = '';
      setConvKey((v) => v + 1);
      setRenaming(null);
      setThread(() => ({ id, chat: null, messages: [] }));
      setPane('chat');
    },
    [setThread, stop],
  );

  // Trocou de conversa (histórico, recentes, voltar do navegador, nova conversa): a tela recomeça.
  useEffect(() => {
    if ((chatId ?? null) === threadRef.current.id) return;
    resetThread(chatId ?? null);
  }, [chatId, resetThread]);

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
   * o Assistente responde. Na decisão, a mesma resposta continua: as partes já na tela mantêm a posição.
   */
  const run = async (request: RunRequest, optimistic: ChatMessage | null, restore?: ComposerSubmit) => {
    stop();
    const controller = new AbortController();
    stream.current = controller;
    toolIndex.current = new Map();
    pendingText.current = '';
    void conversation.current?.scrollToBottom();
    setBusy(true);
    setAnnounce('O Assistente está respondendo…');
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
          if (chat && body && !body.chatId) onChatId(chat.id, { replace: true });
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
        // A decisão não foi aceita (já respondida, expirada, Assistente indisponível): a resposta volta como estava e a
        // conversa é relida, para os cartões mostrarem a situação gravada.
        patchAssistant(() => previous);
        toast.error(errorMessage(e));
        scheduleSync(0);
      } else if (!started && e instanceof ApiError) {
        // Nada começou (Assistente indisponível, teto do mês, muitas perguntas seguidas): a pergunta volta para a caixa.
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
      if (!stream.current) setAnnounce(finished ? 'Resposta do Assistente pronta.' : '');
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

  /** Envio em preparo (lendo os anexos), antes de `run` marcar `stream.current`: barra um segundo envio nesse intervalo. */
  const preparing = useRef(false);
  /** Último pedido de fora já tratado: o mesmo pedido nunca é enviado duas vezes (o StrictMode roda o efeito de novo). */
  const handledRequest = useRef(0);

  const send = async (value: ComposerSubmit) => {
    // `stream.current`, e não `busy`: um pedido vindo de fora (a pílula da Área de trabalho) envia logo depois de parar a
    // resposta anterior, antes de o estado `busy` da tela ser atualizado.
    if (stream.current || preparing.current) return;
    preparing.current = true;
    // Lida já no envio: a pessoa pode mudar de página enquanto os anexos são preparados.
    const page = getPage();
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
      preparing.current = false;
      toast.error('Não foi possível ler os arquivos anexados.');
      setRestoreValue(value);
      return;
    }
    // `run` marca `stream.current` logo no início, antes do primeiro await: daqui em diante é ele que barra outro envio.
    preparing.current = false;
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
          ...(page ? { page } : {}),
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
    // O servidor usa a página em que a pergunta foi feita; esta só vale para as mensagens antigas, que não a guardaram.
    const page = getPage();
    void run(
      { kind: 'send', body: { chatId: id, regenerate: true, ...(page ? { page } : {}) } },
      null,
    );
  };

  const suggest = (skill: ChatSkill) => {
    if (INSTANT.has(skill.id) && !skill.mention)
      void send({ content: '', mentions: [], skill, attachments: [] });
    else composer.current?.applySkill(skill);
  };

  // Pedido vindo de fora do chat (a pílula da Área de trabalho, "Conversar sobre este processo", o histórico): o que traz
  // um item, uma habilidade ou uma pergunta começa uma conversa nova.
  useEffect(() => {
    if (!request || !config.data || !composer.current) return;
    if (handledRequest.current === request.id) return;
    handledRequest.current = request.id;
    onRequestDone();
    if (request.view === 'history') {
      setPane('history');
      return;
    }
    handleRequest(request);
    // `handleRequest` muda a cada render; o pedido é tratado uma vez só (handledRequest e onRequestDone).
  }, [request, config.data, skills, status.isPending, feature.visible]);

  /**
   * Trata um pedido (de fora do chat ou de uma sugestão da página): o que traz um item, uma habilidade ou uma pergunta
   * começa uma conversa nova; a pergunta pronta já é enviada, com a habilidade e os itens citados.
   */
  function handleRequest(request: CaptainRequest) {
    if (!config.data || !composer.current) return;
    const fresh = !!(request.prefill || request.send !== undefined || request.skill || request.picker);
    if (fresh && (threadRef.current.id || threadRef.current.messages.length)) {
      resetThread(null);
      onChatId(null, { replace: true });
    }
    setPane('chat');
    if (request.send !== undefined) {
      const mentions = (request.mentions ?? []).filter((m) => config.data.mentionTypes.includes(m.type));
      void send({
        content: request.send,
        mentions,
        skill: (request.skill && skills.find((s) => s.id === request.skill)) || null,
        attachments: [],
      });
      return;
    }
    const skill = request.skill ? skills.find((s) => s.id === request.skill) : undefined;
    if (skill) {
      suggest(skill);
      return;
    }
    if (request.picker) {
      // Depois de o painel se acomodar na moldura: aberta antes, a lista perdia o foco e fechava, e sobrava só o "@".
      setTimeout(() => composer.current?.openPicker('mention'), 60);
      return;
    }
    const prefill = request.prefill;
    if (prefill) {
      const mention =
        prefill.mention && config.data.mentionTypes.includes(prefill.mention.type)
          ? { ...prefill.mention, label: prefill.mention.label || MENTION_META[prefill.mention.type].label }
          : null;
      composer.current.prefill({
        text: prefill.text,
        skill: skills.find((s) => s.id === prefill.skill) ?? null,
        mention,
      });
    }
    composer.current.focus();
  }

  // O painel abriu (ou mudou de moldura): a caixa recebe o foco.
  useEffect(() => {
    if (focusKey) composer.current?.focus();
  }, [focusKey]);

  // ---------- conversas ----------

  const newChat = () => {
    setPane('chat');
    if (!chatId && !threadRef.current.messages.length) return composer.current?.focus();
    resetThread(null);
    onChatId(null);
    requestAnimationFrame(() => composer.current?.focus());
  };

  const openChat = (id: string) => {
    setPane('chat');
    if (id === threadRef.current.id) return;
    onChatId(id);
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
      if (threadRef.current.id === chat.id) {
        resetThread(null);
        onChatId(null, { replace: true });
      }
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

  const isFull = mode === 'full';
  const col = isFull ? FULL_COLUMN : PANEL_COLUMN;
  const admin = perms.can('admin.access');

  /** Botões do topo do painel: o layout (barra lateral, flutuante, tela cheia) e fechar, como no Breeze. */
  const layoutLabel = (value: CaptainMode, label: string) => (
    <span className="flex w-full min-w-40 items-center gap-6">
      {label}
      {mode === value && <Glyph name="check" size={15} className="ml-auto" />}
    </span>
  );
  const layoutMenu = (
    <Dropdown
      align="end"
      trigger={(p) => (
        <IconButton {...p} size="icon-sm" variant="ghost" label="Alterar layout" className={TOOL}>
          <Icon name={LAYOUT_ICON[mode]} size="md" aria-hidden />
        </IconButton>
      )}
      items={[
        {
          label: layoutLabel('side', 'Barra lateral'),
          icon: <Icon name={LAYOUT_ICON.side} size="sm" aria-hidden />,
          onClick: () => onMode('side'),
        },
        {
          label: layoutLabel('floating', 'Flutuante'),
          icon: <Icon name={LAYOUT_ICON.floating} size="sm" aria-hidden />,
          onClick: () => onMode('floating'),
        },
        {
          label: layoutLabel('full', 'Tela cheia'),
          icon: <Icon name={LAYOUT_ICON.full} size="sm" aria-hidden />,
          onClick: () => onMode('full'),
        },
      ]}
    />
  );
  // Na tela cheia, o layout fica no topo do menu, ao lado de "Assistente" (22/12/2026); com o
  // menu recolhido, ou escondido no celular, fica aqui.
  const headTools = (
    <>
      {isFull && navOpen && feature.visible ? <span className="flex md:hidden">{layoutMenu}</span> : layoutMenu}
      <IconButton size="icon-sm" variant="ghost" label="Fechar o Assistente" className={TOOL} onClick={onClose}>
        <Icon name="times" size="md" aria-hidden />
      </IconButton>
    </>
  );

  if (status.isPending)
    return (
      <div className="captain-breeze flex h-full items-center justify-center" data-mode={mode}>
        <div className="w-48">
          <Skeleton height={32} />
        </div>
      </div>
    );
  if (!feature.visible) {
    return (
      <div className="captain-breeze flex h-full flex-col" data-mode={mode}>
        <div className="captain-breeze-head">
          <span className="flex-1" />
          {headTools}
        </div>
        <div className="px-4 py-10">
          <h1 className="sr-only">Assistente</h1>
          <EmptyState
            title="O Assistente não está ativo neste escritório"
            description="O Assistente responde perguntas sobre processos, prazos, publicações e clientes, calcula prazos e redige minutas. Quem administra o escritório liga em Configurações › Assistente."
            action={
              admin ? (
                <Button onClick={() => navigate('/app/config/captain')}>
                  Abrir as configurações do Assistente
                </Button>
              ) : undefined
            }
          />
        </div>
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
  const title = thread.chat?.title ?? (chatId ? (chats.data?.find((c) => c.id === chatId)?.title ?? '') : '');
  const lastIndex = thread.messages.length - 1;

  const tiles = TILES.map((t) => ({ ...t, skill: skills.find((s) => s.id === t.id) })).filter(
    (t): t is (typeof TILES)[number] & { skill: ChatSkill } => !!t.skill,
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
    if (pane !== 'chat') setPane('chat');
    else if (busy) stop();
  };
  const pick = (skill: ChatSkill) => {
    setPane('chat');
    suggest(skill);
  };

  // Menu "Assistente ▾" do painel (o "Breeze ▾" do HubSpot): conversas, habilidades e, para quem administra, a base de
  // conhecimento e as configurações.
  const brandItems: MenuItem[] = [
    { label: 'Novo chat', icon: <Glyph name="newChat" />, onClick: newChat },
    { label: 'Conversas', icon: <Glyph name="chats" />, onClick: () => setPane('history') },
    { label: 'Habilidades', icon: <Glyph name="skills" />, onClick: () => setPane('skills') },
    {
      label: 'Mostrar barra inferior',
      icon: <Glyph name="eye" />,
      hidden: !pillHidden,
      onClick: () => setPillHidden(false),
    },
    { separator: true, hidden: !admin },
    {
      label: 'Base de conhecimento',
      icon: <Glyph name="knowledge" />,
      hidden: !admin,
      onClick: () => navigate(captainConfigHref('assistant')),
    },
    {
      label: 'Configurações do Assistente',
      icon: <Glyph name="settings" />,
      hidden: !admin,
      onClick: () => navigate(captainConfigHref(CAPTAIN_CONFIG_SECTIONS[0].key)),
    },
  ];

  const renameInHeader = !!thread.chat && renaming?.at === 'header' && renaming.id === thread.chat.id;
  const headerTitle =
    thread.chat && renameInHeader ? (
      <RenameInput
        initial={thread.chat.title}
        onCancel={() => setRenaming(null)}
        onSave={(value) => {
          setRenaming(null);
          if (thread.chat && value !== thread.chat.title) void updateChat(thread.chat, { title: value });
        }}
        className="h-7 min-w-24 flex-1 rounded-none border-0 border-b border-primary bg-transparent px-0 text-sm font-medium text-foreground outline-none"
      />
    ) : title && pane === 'chat' ? (
      <p className="m-0 min-w-0 flex-1 truncate text-sm text-muted-foreground" title={title}>
        {title}
      </p>
    ) : (
      <span className="flex-1" />
    );

  const body =
    pane === 'history' ? (
      <div className={cn(col, 'min-h-0 flex-1 overflow-y-auto pt-1 pb-4')}>
        <PaneTitle title="Conversas" onBack={() => setPane('chat')} />
        <HistoryView
          chats={chats}
          groups={groups}
          search={search}
          chatId={chatId}
          renaming={renaming}
          onSearch={setSearch}
          onOpen={openChat}
          onRename={setRenaming}
          onSaveTitle={(chat, value) => {
            setRenaming(null);
            if (value !== chat.title) void updateChat(chat, { title: value });
          }}
          menu={(chat) => chatMenu(chat, 'list')}
        />
      </div>
    ) : pane === 'skills' ? (
      <div className={cn(col, 'min-h-0 flex-1 overflow-y-auto pt-1 pb-4')}>
        <PaneTitle title="Habilidades" onBack={() => setPane('chat')} />
        <p className="m-0 mb-3 px-1 text-[13px] text-muted-foreground">
          Instruções prontas para as tarefas do dia a dia. Também dá para escolher digitando / na caixa.
        </p>
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {skills.map((skill) => (
            <li key={skill.id}>
              <button
                type="button"
                disabled={!feature.usable}
                onClick={() => pick(skill)}
                className="captain-breeze-skill"
              >
                <Icon name={skillIcon(skill.id)} className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm text-foreground">{skill.label}</span>
                  <span className="block text-xs leading-snug text-muted-foreground">{skill.description}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    ) : empty ? (
      // Conversa nova, como a do Breeze: a marca e "Como posso ajudar?" no alto, as sugestões e os blocos junto da caixa.
      <div className={cn(col, 'flex min-h-0 flex-1 flex-col overflow-y-auto pb-3')}>
        <div className="captain-breeze-hello motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
          <GradientMark size={30} />
          <h2 className="captain-breeze-title">Como posso ajudar{first ? `, ${first}` : ''}?</h2>
        </div>
        <div className="min-h-4 flex-1" />
        {feature.usable && pageSuggestions.length > 0 && (
          <div className="captain-breeze-suggested" role="list" aria-label="Sugerido">
            <p className="captain-breeze-suggested-title">
              <Glyph name="bulb" size={15} />
              Sugerido
            </p>
            {pageSuggestions.map((item) => (
              <div key={item.key} role="listitem">
                <button
                  type="button"
                  className="captain-breeze-suggestion"
                  onClick={() => handleRequest(item.request)}
                >
                  <Glyph name="forward" size={15} />
                  <span>{item.label}</span>
                </button>
              </div>
            ))}
          </div>
        )}
        {feature.usable && tiles.length > 0 && (
          <div className="captain-breeze-tiles">
            {tiles.map((tile) => (
              <button
                key={tile.id}
                type="button"
                className="captain-breeze-tile"
                onClick={() => pick(tile.skill)}
              >
                <Glyph name={tile.glyph} />
                <span>{tile.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    ) : (
      <Conversation
        key={`${convKey}${loadingChat ? '-carregando' : ''}`}
        contextRef={conversation}
        initial="instant"
        className="min-h-0"
      >
        <ConversationContent
          className={cn(col, 'gap-6 py-4 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300')}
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
              description="Ela pode ter sido excluída. As conversas com o Assistente são só de quem as começou."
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
        {/* Só a seta, sem fundo, borda nem sombra; `no-fill` tira o cinza que o global.css dá a todo botão só de ícone. */}
        <ConversationScrollButton
          variant="ghost"
          className="no-fill z-10 border-0 bg-transparent text-muted-foreground/60 shadow-none hover:bg-transparent hover:text-foreground/80 dark:hover:bg-transparent"
        >
          <Icon name="arrow-down" className="size-5" />
        </ConversationScrollButton>
      </Conversation>
    );

  return (
    // Escape fecha o histórico ou as habilidades, ou para a resposta (o composer, os menus e o renomear tratam o deles antes).
    <IconSetProvider value={CHAT_ICONS}>
      <div
        data-mode={mode}
        onKeyDown={onPageKeyDown}
        className="captain-chat captain-breeze relative flex h-full min-h-0 w-full overflow-hidden"
      >
        <p className="sr-only" role="status">
          {announce}
        </p>
        {/* O menu fica montado e a largura anima de 280 px a 0 ao recolher (17/12/2026); recolhido, sai do foco e da leitura. */}
        {isFull && (
          <div
            className="captain-breeze-nav-slot"
            data-open={navOpen || undefined}
            data-resizing={navResizing || undefined}
            style={{ '--captain-nav-w': `${navWidth}px` } as CSSProperties}
            inert={!navOpen}
            aria-hidden={!navOpen || undefined}
          >
          <FullNav
            admin={admin}
            pane={pane}
            empty={empty}
            chatId={chatId}
            recent={recent.data ?? []}
            renaming={renaming}
            onNewChat={newChat}
            onPane={setPane}
            onSearch={(value) => {
              setSearch(value);
              if (value) setPane('history');
            }}
            onOpen={openChat}
            onRename={setRenaming}
            onSaveTitle={(chat, value) => {
              setRenaming(null);
              if (value !== chat.title) void updateChat(chat, { title: value });
            }}
            menu={(chat) => chatMenu(chat, 'list')}
            onConfig={(href) => navigate(href)}
            tools={layoutMenu}
          />
          </div>
        )}
        {isFull && navOpen && (
          <NavResizer
            width={navWidth}
            resizing={navResizing}
            onWidth={setNavWidth}
            onResizing={setNavResizing}
          />
        )}
        <section className="relative flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Conversa com o Assistente">
          {/* Topo: na tela cheia, o botão do menu e o título da conversa; no painel, o "Assistente ▾" (que arrasta a janela
              flutuante). À direita, os créditos, as opções da conversa, o layout (na tela cheia, no menu) e fechar. */}
          <header data-captain-drag="" className="captain-breeze-head">
            {isFull ? (
              <IconButton
                size="icon-sm"
                variant="ghost"
                label={navOpen ? 'Recolher o menu' : 'Abrir o menu'}
                aria-expanded={navOpen}
                className={TOOL}
                onClick={() => setNavOpen((v) => !v)}
              >
                <Icon name="bars" size="md" aria-hidden />
              </IconButton>
            ) : (
              <Dropdown
                align="start"
                trigger={(p) => (
                  <button {...p} type="button" className="captain-breeze-brand">
                    <GradientMark size={16} />
                    <span>Assistente</span>
                    <Glyph name="chevron" size={14} className="text-muted-foreground" />
                  </button>
                )}
                items={brandItems}
              />
            )}
            {headerTitle}
            {status.data?.credits && <CreditsBadge credits={status.data.credits} compact={!isFull} />}
            {thread.chat && pane === 'chat' && (
              <Dropdown
                align="end"
                trigger={(p) => (
                  <IconButton {...p} size="icon-sm" variant="ghost" label="Opções da conversa" className={TOOL}>
                    <Icon name="ellipsis-h" size="md" aria-hidden />
                  </IconButton>
                )}
                items={chatMenu(thread.chat, 'header')}
              />
            )}
            {headTools}
          </header>

          {!feature.usable && feature.reason && (
            <div className={cn(col, 'pt-2')}>
              <Banner tone="warning" title="O Assistente não pode responder agora">
                {feature.reason}
              </Banner>
            </div>
          )}
          {feature.usable && status.data?.credits?.low && (
            <div className={cn(col, 'pt-2')}>
              <Banner tone="warning">
                Restam {formatCredits(status.data.credits.left)} dos {formatCredits(status.data.credits.total)}{' '}
                créditos do Assistente neste mês. Quando acabarem, ele volta a responder no dia 1º.
              </Banner>
            </div>
          )}

          {body}

          {/* A caixa fica montada também no histórico e nas habilidades (escondida), para não perder o texto. */}
          {!missing && (
            <div className={cn(col, 'relative shrink-0 pb-2', pane !== 'chat' && 'hidden')}>
              {/* Barra cinza de cima da caixa: escolhe o processo ou cliente e, escolhido, mostra o item aqui (com o × para
                  tirar), no lugar do selo dentro da caixa (17/12/2026). */}
              <div className="captain-breeze-scope" data-filled={scope.length > 0 || undefined}>
                {scope.length === 0 ? (
                  <button
                    type="button"
                    className="captain-breeze-scope-pick"
                    disabled={!feature.usable}
                    onClick={() => composer.current?.openPicker('mention')}
                  >
                    <Glyph name="folder" size={14} />
                    <span>Escolher processo ou cliente</span>
                  </button>
                ) : (
                  scope.map((m) => (
                    <span
                      key={`${m.type}:${m.id}`}
                      className="captain-breeze-scope-item"
                      title={`${MENTION_META[m.type].label}${m.sublabel ? ` · ${m.sublabel}` : ''}`}
                    >
                      <Icon name={mentionIcon(m.type)} className="size-3.5 shrink-0" aria-hidden />
                      <span className="min-w-0 truncate">{m.label}</span>
                      <button
                        type="button"
                        className="captain-breeze-scope-remove"
                        aria-label={`Tirar ${m.label}`}
                        title={`Tirar ${m.label}`}
                        onClick={() => {
                          composer.current?.removeMention(m);
                          composer.current?.focus();
                        }}
                      >
                        <Icon name="times" className="size-3" aria-hidden />
                      </button>
                    </span>
                  ))
                )}
              </div>
              <Composer
                ref={composer}
                autoFocus
                stacked
                placeholder="Pergunte ao Assistente ou @mencione"
                mentionsOutside
                onMentionsChange={setScope}
                {...composerProps}
              />
              <p className="m-0 pt-1.5 text-center text-[11px] leading-4 text-muted-foreground">
                O conteúdo gerado por IA pode ser impreciso. Confira prazos e dados importantes.
              </p>
            </div>
          )}
        </section>
      </div>
    </IconSetProvider>
  );
}

/** Título do histórico e das habilidades no painel, com a volta para a conversa. */
function PaneTitle({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="mb-2 flex items-center gap-1">
      <IconButton size="icon-sm" variant="ghost" label="Voltar" className={TOOL} onClick={onBack}>
        <Icon name="angle-left" size="md" aria-hidden />
      </IconButton>
      <h2 className="m-0 text-sm font-medium text-foreground">{title}</h2>
    </div>
  );
}

/**
 * Menu da tela cheia (280 px, como o do Breeze): a marca, a busca nas conversas, Novo chat, Conversas, Habilidades, a
 * base de conhecimento (para quem administra) e as conversas recentes, com as fixadas primeiro.
 */
function FullNav({
  admin,
  pane,
  empty,
  chatId,
  recent,
  renaming,
  onNewChat,
  onPane,
  onSearch,
  onOpen,
  onRename,
  onSaveTitle,
  menu,
  onConfig,
  tools,
}: {
  admin: boolean;
  pane: 'chat' | 'history' | 'skills';
  empty: boolean;
  chatId: string | undefined;
  recent: ChatSummary[];
  renaming: { id: string; at: 'list' | 'header' } | null;
  onNewChat: () => void;
  onPane: (pane: 'chat' | 'history' | 'skills') => void;
  onSearch: (value: string) => void;
  onOpen: (id: string) => void;
  onRename: (value: { id: string; at: 'list' | 'header' } | null) => void;
  onSaveTitle: (chat: ChatSummary, value: string) => void;
  menu: (chat: ChatSummary) => MenuItem[];
  onConfig: (href: string) => void;
  /** Botões à direita do "Assistente", no topo do menu. */
  tools: ReactNode;
}) {
  const item = (current: boolean, glyph: BreezeGlyphName, label: string, onClick: () => void) => (
    <button
      type="button"
      aria-current={current ? 'page' : undefined}
      onClick={onClick}
      className="captain-breeze-nav-item"
    >
      <Glyph name={glyph} />
      {label}
    </button>
  );
  const list = recent.slice(0, 20);
  return (
    <nav aria-label="Menu do Assistente" className="captain-breeze-nav">
      <div className="-mt-0.5 mb-1.5 flex h-8 items-center gap-2 pl-2">
        <GradientMark size={16} />
        <span className="text-sm font-medium text-foreground">Assistente</span>
        <Badge
          tone="info"
          className="h-[18px] min-h-[18px] px-1.5 py-0.5 leading-[1.4px] [text-box:trim-both_cap_alphabetic]"
        >
          Beta
        </Badge>
        <span className="ml-auto flex">{tools}</span>
      </div>
      <SearchBox
        value=""
        onCommit={onSearch}
        commitDelay={250}
        inputLabel="Pesquisar nas conversas"
        placeholder="Pesquisar…"
        className="mb-2 w-full"
      />
      {item(pane === 'chat' && empty, 'newChat', 'Novo chat', onNewChat)}
      {item(pane === 'history', 'chats', 'Conversas', () => onPane('history'))}
      {item(pane === 'skills', 'skills', 'Habilidades', () => onPane('skills'))}
      {admin && (
        <>
          <span aria-hidden className="mx-2 my-2 h-px bg-border" />
          {item(false, 'knowledge', 'Base de conhecimento', () => onConfig(captainConfigHref('assistant')))}
          {item(false, 'settings', 'Configurações', () =>
            onConfig(captainConfigHref(CAPTAIN_CONFIG_SECTIONS[0].key)),
          )}
        </>
      )}
      {list.length > 0 && (
        <>
          <p className="m-0 px-2 pt-4 pb-1 text-xs text-muted-foreground">Recentes</p>
          <ul className="m-0 flex list-none flex-col gap-px p-0">
            {list.map((chat) => (
              <ConversationItem key={chat.id} className="captain-breeze-recent-row group/chat relative">
                {renaming?.at === 'list' && renaming.id === chat.id ? (
                  <RenameInput
                    initial={chat.title}
                    onCancel={() => onRename(null)}
                    onSave={(value) => onSaveTitle(chat, value)}
                  />
                ) : (
                  <>
                    <TitleTip title={chat.title}>
                      {(titleRef) => (
                        <button
                          type="button"
                          aria-current={chat.id === chatId && pane === 'chat' ? 'page' : undefined}
                          onClick={() => onOpen(chat.id)}
                          className="captain-breeze-recent"
                        >
                          <span ref={titleRef} className="min-w-0 flex-1 truncate">
                            {chat.title}
                          </span>
                          {chat.pinned && <PinnedMark />}
                        </button>
                      )}
                    </TitleTip>
                    <span className="absolute top-1/2 right-1 -translate-y-1/2 opacity-0 transition-opacity group-hover/chat:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100">
                      <Dropdown
                        align="end"
                        trigger={(p) => (
                          <IconButton
                            {...p}
                            size="icon-xs"
                            variant="ghost"
                            label={`Opções da conversa ${chat.title}`}
                            title="Opções da conversa"
                            className={TOOL}
                          >
                            <Icon name="ellipsis-h" size="sm" aria-hidden />
                          </IconButton>
                        )}
                        items={menu(chat)}
                      />
                    </span>
                  </>
                )}
              </ConversationItem>
            ))}
          </ul>
        </>
      )}
    </nav>
  );
}

/**
 * Saldo de créditos do mês no cabeçalho do chat: na cor do Assistente (o mesmo selo do botão Análise profunda ligado), em
 * amarelo a partir de 20% e em vermelho quando acabou. A dica
 * mostra o total e quanto já foi usado, no Tooltip do app.
 */
function CreditsBadge({ credits, compact = false }: { credits: CaptainCredits; compact?: boolean }) {
  const left = formatCredits(credits.left);
  return (
    <Tooltip
      content={`Créditos do Assistente neste mês: ${formatCredits(credits.used)} usados de ${formatCredits(credits.total)}.`}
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
        {/* A marca do Assistente na cor do texto do selo, como o ícone do botão Análise profunda. */}
        <CaptainMark size={14} className="" />
        {credits.blocked
          ? 'Sem créditos'
          : compact
            ? left
            : `${left} ${left === '1' ? 'crédito restante' : 'créditos restantes'}`}
      </span>
    </Tooltip>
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
  onOpen: (id: string) => void;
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
            : 'Suas conversas com o Assistente aparecem aqui. Só você as vê.'}
        </p>
      )}
      <nav aria-label="Histórico de conversas">
        {groups.map((group) => (
          <section key={group.label} aria-label={group.label} className="mt-4 first:mt-0">
            <h3 className="m-0 px-3 pb-1.5 text-sm font-normal text-muted-foreground">{group.label}</h3>
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
              {group.chats.map((chat) => (
                <ConversationItem key={chat.id} className="group/chat relative">
                  {renaming?.at === 'list' && renaming.id === chat.id ? (
                    <RenameInput
                      initial={chat.title}
                      onCancel={() => onRename(null)}
                      onSave={(value) => onSaveTitle(chat, value)}
                    />
                  ) : (
                    <>
                      <TitleTip title={chat.title}>
                        {(titleRef) => (
                          <button
                            type="button"
                            onClick={() => onOpen(chat.id)}
                            className={cn(
                              'flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent py-2 pr-9 pl-3 text-left text-sm text-foreground transition-colors hover:bg-action-hover',
                              chat.id === chatId && 'bg-accent font-medium text-accent-foreground',
                            )}
                          >
                            <span ref={titleRef} className="min-w-0 flex-1 truncate">
                              {chat.title}
                            </span>
                            {chat.pinned && <PinnedMark />}
                          </button>
                        )}
                      </TitleTip>
                      <span className="absolute top-1/2 right-1 -translate-y-1/2 opacity-0 transition-opacity group-hover/chat:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 max-md:opacity-100">
                        <Dropdown
                          align="end"
                          trigger={(p) => (
                            <IconButton
                              {...p}
                              size="icon-xs"
                              variant="ghost"
                              label={`Opções da conversa ${chat.title}`}
                              title="Opções da conversa"
                            >
                              <Icon name="ellipsis-h" size="sm" aria-hidden />
                            </IconButton>
                          )}
                          items={menu(chat)}
                        />
                      </span>
                    </>
                  )}
                </ConversationItem>
              ))}
            </ul>
          </section>
        ))}
      </nav>
    </div>
  );
}
