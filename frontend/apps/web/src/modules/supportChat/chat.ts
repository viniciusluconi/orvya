import { masks } from '@orvya/ui';

/**
 * Regras do chat de suporte dentro do app (o ícone no canto): o mesmo canal do chat do site no Atendimento do Super
 * Admin, para quem já está logado. Sem pergunta de conta nem de e-mail: a conversa guiada pede só o telefone e a
 * mensagem. Funções puras, testadas em chat.test.ts.
 */

export const MAX_TEXT = 1000;
export const MAX_LINKS = 3;
/** Consulta das mensagens: com o painel aberto e fechado (só com atendimento aberto). */
export const POLL_OPEN = 4_000;
export const POLL_CLOSED = 30_000;
/** Intervalo mínimo entre mensagens e no máximo 20 em 10 minutos, no navegador (o servidor tem os próprios limites). */
export const MIN_GAP = 1_500;
export const BURST = { count: 20, windowMs: 10 * 60_000 };
/** Com o assistente virtual ligado, os pontinhos aparecem logo depois de cada mensagem, até a resposta ou 45 s. */
export const ASSISTANT_WAIT = 45_000;
/** Pontinhos antes de cada pergunta da conversa guiada (sem atraso com `prefers-reduced-motion`). */
export const QUESTION_DELAY = 650;
export const SUPPORT_EMAIL = 'suporte@orvya.net';
export const SUPPORT_CHAT_PANEL_ID = 'support-chat-panel';

/** `ASSISTANT`: resposta do assistente virtual com IA, sempre identificado como IA. */
export type ChatAuthor = 'VISITOR' | 'TEAM' | 'ASSISTANT' | 'SYSTEM';
export interface ChatMessage { id: string; seq: number; author: ChatAuthor; text: string; at: string }

/** `GET /support/chat/status`. `phone`: o último telefone do chat ou o celular do perfil, só com dígitos. */
/** `preview`: a equipe da plataforma no próprio escritório vê o painel, mas não começa nem envia atendimento. */
export interface ChatStatus { enabled: boolean; online: boolean; hours: string; assistant: boolean; open: boolean; phone: string | null; preview: boolean }
/** `POST /support/chat`. */
export interface ChatStarted { status: 'open' | 'closed'; online: boolean; messages: ChatMessage[] }
/** `GET /support/chat/messages?after=`. */
export interface ChatPoll extends ChatStarted { typing: boolean }

/** Resposta da prévia da equipe da plataforma ao tentar enviar. */
export const PREVIEW_NOTICE = 'Prévia da equipe do Orvya: a mensagem não é enviada.';

const AUTHORS: ChatAuthor[] = ['VISITOR', 'TEAM', 'ASSISTANT', 'SYSTEM'];

export const isMessage = (m: unknown): m is ChatMessage => {
  const x = m as ChatMessage | null;
  return !!x && typeof x.id === 'string' && Number.isFinite(x.seq) && AUTHORS.includes(x.author) && typeof x.text === 'string' && typeof x.at === 'string';
};

/** Situação como a tela usa: campos ausentes valem como desligados. */
export function normalizeStatus(raw: Partial<ChatStatus> | null | undefined): ChatStatus {
  return {
    enabled: raw?.enabled === true,
    online: raw?.online === true,
    hours: typeof raw?.hours === 'string' ? raw.hours.trim() : '',
    assistant: raw?.assistant === true,
    open: raw?.open === true,
    phone: typeof raw?.phone === 'string' && raw.phone.trim() ? raw.phone.trim() : null,
    preview: raw?.preview === true,
  };
}

/** Linha de status do cabeçalho, com a bolinha verde quando alguém responde agora. */
export function statusLine(status: ChatStatus | null): { text: string; online: boolean } | null {
  if (!status) return null;
  if (!status.enabled) return { text: 'Atendimento por e-mail', online: false };
  if (status.online) return { text: 'Equipe online', online: true };
  if (status.assistant) return { text: status.hours ? `Assistente virtual online · equipe em ${status.hours}` : 'Assistente virtual online', online: true };
  return { text: status.hours ? `Fora do horário · ${status.hours}` : 'Fora do horário', online: false };
}

/** Quem escreveu, como a pessoa vê: a equipe, o assistente virtual (sempre como IA) ou ninguém (avisos). */
export function authorLabel(author: ChatAuthor): string | null {
  if (author === 'TEAM') return 'Equipe Orvya';
  if (author === 'ASSISTANT') return 'Assistente virtual · IA';
  return null;
}

/** Como chamar a pessoa: o apelido do perfil ou o primeiro nome. */
export const callName = (user: { name: string; nickname?: string | null }) => user.nickname?.trim() || user.name.trim().split(/\s+/)[0] || '';

/**
 * Abertura da conversa guiada (26/11/2026, pedido do dono): primeiro a saudação, sem pedir nada; depois o telefone, com o
 * motivo; por fim, a mensagem.
 */
export const greeting = (name: string) => `Olá${name ? `, ${name}` : ''}! Que bom ter você por aqui. Estamos prontos para ajudar no que você precisar.`;
export const phoneQuestion = () => 'Antes de começarmos, poderia nos informar o melhor telefone para contato? Assim conseguimos falar com você se a conversa for interrompida.';
export const MESSAGE_QUESTION = 'Muito obrigado! Agora conte para nós: como podemos ajudar você hoje?';

/** Aviso de recebido logo depois do começo, sem o assistente virtual (some quando chega a primeira resposta). */
export const receivedNotice = (status: ChatStatus | null) => status?.online || !status?.hours
  ? 'Recebemos a sua mensagem! A equipe já vai responder por aqui.'
  : `Recebemos a sua mensagem! A equipe atende em ${status.hours} e responde por aqui.`;

// ---------------------------------------------------------------- texto

const LINK_RE = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;

/** Texto como o servidor aceita: sem caracteres de controle (menos a quebra de linha), sem linhas em branco demais. */
export function cleanText(raw: string): string {
  return raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

export const linkCount = (text: string) => (text.match(LINK_RE) ?? []).length;

/** Erro do texto de uma mensagem, ou `null`. */
export function textError(raw: string): string | null {
  const text = cleanText(raw);
  if (!text) return 'Escreva a mensagem.';
  if (text.length > MAX_TEXT) return `Use no máximo ${MAX_TEXT.toLocaleString('pt-BR')} caracteres.`;
  if (linkCount(text) > MAX_LINKS) return `Envie no máximo ${MAX_LINKS} links por mensagem.`;
  return null;
}

/** Controle de envio no navegador: intervalo mínimo e no máximo 20 mensagens em 10 minutos. */
export function sendGate(history: number[], now: number): string | null {
  const recent = history.filter((t) => now - t < BURST.windowMs);
  if (recent.length && now - recent[recent.length - 1] < MIN_GAP) return 'Aguarde um instante antes de mandar outra mensagem.';
  if (recent.length >= BURST.count) return 'Você mandou muitas mensagens seguidas. Aguarde alguns minutos para continuar.';
  return null;
}

export type TextPart = { text: string; href?: string };

/** Texto com os links (só http e https) separados, para virarem `<a>`; o resto é texto, nunca HTML. */
export function linkParts(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(LINK_RE)) {
    const raw = match[0].replace(/[.,;:!?)]+$/, '');
    const start = match.index ?? 0;
    if (start > last) parts.push({ text: text.slice(last, start) });
    const href = /^www\./i.test(raw) ? `https://${raw}` : raw;
    let ok = false;
    try { ok = ['http:', 'https:'].includes(new URL(href).protocol); } catch { ok = false; }
    parts.push(ok ? { text: raw, href } : { text: raw });
    last = start + raw.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

/** Junta as mensagens novas às da tela, sem repetir (pelo `id`) e na ordem do servidor (`seq`). */
export function mergeMessages(current: ChatMessage[], incoming: unknown[]): ChatMessage[] {
  const byId = new Map(current.map((m) => [m.id, m]));
  for (const m of incoming) if (isMessage(m)) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

// ---------------------------------------------------------------- telefone

/**
 * Telefone em E.164, só com dígitos, como o servidor normaliza (`App\Core\Support\Phone::e164`): brasileiro com DDD
 * (10 ou 11 dígitos, com ou sem +55) ou de outro país com "+" (ou "00") na frente. `null` quando não vale.
 */
export function phoneE164(input: string | null | undefined): string | null {
  const raw = (input ?? '').trim();
  if (!raw) return null;
  const international = raw.startsWith('+') || raw.startsWith('00');
  let digits = raw.replace(/\D+/g, '');
  if (raw.startsWith('00')) digits = digits.slice(2);
  if (!international) {
    digits = digits.replace(/^0+/, '');
    if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  }
  if (digits.startsWith('55') && digits.length >= 12) return /^[1-9][1-9](\d{8}|9\d{8})$/.test(digits.slice(2)) ? digits : null;
  return international && /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

/** Erro do telefone digitado, ou `null`. */
export function phoneError(raw: string): string | null {
  if (!raw.trim()) return 'Informe o telefone.';
  return phoneE164(raw) ? null : 'Use o DDD e o número, como (45) 99999-1234, ou + e o código do país.';
}

/**
 * Telefone já conhecido (o do chat ou o celular do perfil), só com dígitos, com ou sem o 55: primeiro como brasileiro e,
 * se não for, como internacional.
 */
export function knownPhone(raw: string | null | undefined): string | null {
  const digits = (raw ?? '').replace(/\D/g, '');
  if (!digits) return null;
  return phoneE164(digits) ?? phoneE164(`+${digits}`);
}

/** Telefone para mostrar: brasileiro como "(45) 99999-1234"; de outro país, "+" e os dígitos. */
export function formatPhone(value: string | null | undefined): string {
  const digits = (value ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) return masks.phone(digits.slice(2));
  return `+${digits}`;
}
