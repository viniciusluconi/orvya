import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, errorMessage } from '@/lib/api';
import { chatApi, isAborted, isChatDisabled, isChatNotFound } from './api';
import {
  ASSISTANT_WAIT, POLL_CLOSED, POLL_OPEN, PREVIEW_NOTICE, cleanText, isMessage, mergeMessages, normalizeStatus, receivedNotice, sendGate, textError,
  type ChatMessage, type ChatStatus,
} from './chat';

/**
 * `loading`: buscando a situação; `failed`: a situação não veio (rede, servidor); `off`: chat no app desligado;
 * `guided`: sem atendimento aberto (a conversa guiada); `talk`: a conversa com o suporte.
 */
export type ChatPhase = 'loading' | 'failed' | 'off' | 'guided' | 'talk';

/** Balões da conversa guiada que continuam na tela depois do início (as perguntas e o telefone escolhido). */
export interface IntroBubble { key: string; from: 'support' | 'visitor'; text: string }

export interface StartProblem { field?: 'phone' | 'message'; message: string }

export interface SupportChat {
  status: ChatStatus | null;
  phase: ChatPhase;
  messages: ChatMessage[];
  intro: IntroBubble[] | null;
  /** Mensagem da pessoa a caminho do servidor (o balão com "Enviando…"). */
  pending: string | null;
  /** Os três pontinhos: a equipe digitando no Super Admin ou o assistente virtual depois da mensagem da pessoa. */
  typing: boolean;
  /** O atendimento foi encerrado (escrever de novo reabre). */
  closed: boolean;
  /** "Recebemos a sua mensagem!": depois do começo, sem o assistente virtual, até chegar a primeira resposta. */
  received: string | null;
  /** Respostas que chegaram com o painel fechado. */
  unread: number;
  /** Muda a cada volta para a conversa guiada (o painel recomeça as perguntas). */
  round: number;
  check: (raw: string) => string | null;
  start: (phone: string, raw: string, intro: IntroBubble[]) => Promise<StartProblem | null>;
  send: (raw: string) => Promise<string | null>;
  retry: () => Promise<void>;
}

/** Última mensagem vista com o painel aberto, para contar só as novas no botão também depois de recarregar a página. */
const SEEN_KEY = 'orvya.supportChat.seen';

function readSeen(user: string): number {
  try {
    const data = JSON.parse(localStorage.getItem(SEEN_KEY) ?? 'null') as { user?: unknown; seq?: unknown } | null;
    return data && data.user === user && Number.isFinite(data.seq) ? Number(data.seq) : 0;
  } catch {
    return 0;
  }
}

function writeSeen(user: string, seq: number) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify({ user, seq })); } catch { /* Sem armazenamento: as não lidas valem só nesta página. */ }
}

const OFF: ChatStatus = { enabled: false, online: false, hours: '', assistant: false, open: false, phone: null, preview: false };

/**
 * Estado do chat de suporte (fica no botão do canto, que é leve; o painel vem depois). Busca a situação ao montar e,
 * com atendimento aberto, consulta as mensagens a cada 4 s com o painel aberto e a cada 30 s fechado, pausa com a aba
 * oculta e recua nas falhas.
 */
export function useSupportChat({ open, userId }: { open: boolean; userId: string }): SupportChat {
  const [status, setStatus] = useState<ChatStatus | null>(null);
  const [phase, setPhase] = useState<ChatPhase>('loading');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [intro, setIntro] = useState<IntroBubble[] | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [serverTyping, setServerTyping] = useState(false);
  const [waitUntil, setWaitUntil] = useState(0);
  const [closed, setClosed] = useState(false);
  const [received, setReceived] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const [round, setRound] = useState(0);
  const seq = useRef(0);
  const seen = useRef(readSeen(userId));
  const sent = useRef<number[]>([]);
  const lastFetch = useRef(0);
  const failures = useRef(0);
  const openRef = useRef(open);
  const statusRef = useRef(status);
  useEffect(() => { statusRef.current = status; }, [status]);

  const markSeen = useCallback(() => {
    if (seq.current <= seen.current) return;
    seen.current = seq.current;
    writeSeen(userId, seq.current);
  }, [userId]);

  useEffect(() => {
    openRef.current = open;
    if (!open) return;
    setUnread(0);
    markSeen();
  }, [open, markSeen]);

  /** Mensagens que chegaram: entram na tela e, com o painel fechado, as respostas novas contam no botão. */
  const absorb = useCallback((incoming: unknown) => {
    const list = (Array.isArray(incoming) ? incoming : []).filter(isMessage);
    if (!list.length) return;
    const fresh = list.filter((m) => m.seq > seq.current);
    seq.current = Math.max(seq.current, ...list.map((m) => m.seq));
    setMessages((current) => mergeMessages(current, list));
    if (fresh.some((m) => m.author !== 'VISITOR')) { setWaitUntil(0); setReceived(null); }
    if (openRef.current) markSeen();
    else {
      const replies = fresh.filter((m) => m.author !== 'VISITOR' && m.seq > seen.current).length;
      if (replies) setUnread((n) => n + replies);
    }
  }, [markSeen]);

  const restart = useCallback(() => {
    // Sem atendimento: a numeração da próxima conversa começa de novo.
    seq.current = 0;
    seen.current = 0;
    writeSeen(userId, 0);
    setMessages([]);
    setIntro(null);
    setReceived(null);
    setServerTyping(false);
    setWaitUntil(0);
    setClosed(false);
    setUnread(0);
    setStatus((s) => (s ? { ...s, open: false } : s));
    setRound((r) => r + 1);
    setPhase('guided');
  }, [userId]);

  const disable = useCallback(() => {
    setStatus((s) => ({ ...(s ?? OFF), enabled: false, online: false, assistant: false }));
    setServerTyping(false);
    setWaitUntil(0);
    setUnread(0);
    setPhase('off');
  }, []);

  const load = useCallback(async () => {
    setPhase('loading');
    try {
      const s = normalizeStatus(await chatApi.status());
      setStatus(s);
      if (!s.enabled) setPhase('off');
      else if (s.open) {
        lastFetch.current = 0;
        setPhase('talk');
      } else setPhase('guided');
    } catch (e) {
      if (isAborted(e)) return;
      if (isChatDisabled(e)) disable();
      else setPhase('failed');
    }
  }, [disable]);

  useEffect(() => { void load(); }, [load]);

  /** Uma consulta das mensagens; devolve em quanto tempo consultar de novo (ou `null` para parar). */
  const pollOnce = useCallback(async (): Promise<number | null> => {
    try {
      const res = await chatApi.messages(seq.current);
      lastFetch.current = Date.now();
      failures.current = 0;
      setStatus((s) => (s ? { ...s, online: res?.online === true } : s));
      setClosed(res?.status === 'closed');
      setServerTyping(res?.typing === true);
      absorb(res?.messages);
      return openRef.current ? POLL_OPEN : POLL_CLOSED;
    } catch (e) {
      if (isAborted(e)) return openRef.current ? POLL_OPEN : POLL_CLOSED;
      if (isChatNotFound(e)) { restart(); return null; }
      if (isChatDisabled(e)) { disable(); return null; }
      failures.current += 1;
      return Math.min(60_000, 10_000 * failures.current);
    }
  }, [absorb, restart, disable]);

  useEffect(() => {
    // Atendimento encerrado e painel fechado: nada a buscar até a pessoa abrir o chat ou escrever de novo.
    if (phase !== 'talk' || (closed && !open)) return;
    let cancelled = false;
    let busy = false;
    let timer = 0;
    const schedule = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void run(), ms);
    };
    const run = async () => {
      // Aba oculta: para aqui e volta no visibilitychange.
      if (cancelled || busy || document.visibilityState === 'hidden') return;
      busy = true;
      const next = await pollOnce();
      busy = false;
      if (!cancelled && next !== null) schedule(next);
    };
    const interval = open ? POLL_OPEN : POLL_CLOSED;
    schedule(Math.max(0, interval - (Date.now() - lastFetch.current)));
    const onVisibility = () => { if (document.visibilityState === 'visible') schedule(300); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [phase, open, closed, pollOnce]);

  // Os pontinhos do assistente param sozinhos depois de 45 s sem resposta.
  useEffect(() => {
    if (!waitUntil) return;
    const timer = window.setTimeout(() => setWaitUntil(0), Math.max(0, waitUntil - Date.now()));
    return () => window.clearTimeout(timer);
  }, [waitUntil]);

  const check = useCallback((raw: string) => textError(raw) ?? sendGate(sent.current, Date.now()), []);

  const start = useCallback(async (phone: string, raw: string, bubbles: IntroBubble[]): Promise<StartProblem | null> => {
    const problem = check(raw);
    if (problem) return { field: 'message', message: problem };
    if (statusRef.current?.preview) return { field: 'message', message: PREVIEW_NOTICE };
    const text = cleanText(raw);
    sent.current.push(Date.now());
    setPending(text);
    try {
      const res = await chatApi.start({ phone, message: text, page: window.location.pathname.slice(0, 300) });
      seq.current = 0;
      seen.current = 0;
      setMessages([]);
      setIntro(bubbles);
      setClosed(res?.status === 'closed');
      setStatus((s) => (s ? { ...s, online: res?.online === true, open: true } : s));
      absorb(res?.messages);
      lastFetch.current = Date.now();
      failures.current = 0;
      if (statusRef.current?.assistant) setWaitUntil(Date.now() + ASSISTANT_WAIT);
      else if (!(Array.isArray(res?.messages) ? res.messages : []).some((m) => isMessage(m) && m.author !== 'VISITOR')) {
        setReceived(receivedNotice(statusRef.current && { ...statusRef.current, online: res?.online === true }));
      }
      setPhase('talk');
      return null;
    } catch (e) {
      if (isChatDisabled(e)) { disable(); return null; }
      if (e instanceof ApiError) {
        const fields = e.fieldErrors;
        if (fields.phone) return { field: 'phone', message: fields.phone };
        if (fields.message) return { field: 'message', message: fields.message };
      }
      return { message: errorMessage(e) };
    } finally {
      setPending(null);
    }
  }, [check, absorb, disable]);

  const send = useCallback(async (raw: string): Promise<string | null> => {
    const problem = check(raw);
    if (problem) return problem;
    if (statusRef.current?.preview) return PREVIEW_NOTICE;
    const text = cleanText(raw);
    sent.current.push(Date.now());
    setPending(text);
    try {
      const res = await chatApi.send(text);
      absorb(res?.message ? [res.message] : []);
      setClosed(false);
      if (statusRef.current?.assistant) setWaitUntil(Date.now() + ASSISTANT_WAIT);
      return null;
    } catch (e) {
      if (isChatNotFound(e)) { restart(); return null; }
      if (isChatDisabled(e)) { disable(); return null; }
      return errorMessage(e);
    } finally {
      setPending(null);
    }
  }, [check, absorb, restart, disable]);

  return {
    status,
    phase,
    messages,
    intro,
    pending,
    typing: !pending && phase === 'talk' && (serverTyping || (!!status?.assistant && waitUntil > 0)),
    closed,
    received,
    unread,
    round,
    check,
    start,
    send,
    retry: load,
  };
}
