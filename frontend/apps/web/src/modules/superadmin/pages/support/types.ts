// Tipos da API do Atendimento (Super Admin › Atendimento, GET/POST /superadmin/support/...).
import type { BadgeTone, IconName } from '@orvya/ui';

export type SupportMode = 'AI' | 'HUMAN';
export type MediaType = 'image' | 'video' | 'audio' | 'document';
export type SupportChannelKey = 'WHATSAPP' | 'SITE' | 'APP';
/** De onde veio a conversa do canal do site: o orvya.net ou o chat no canto do app. */
export type SiteChatSource = 'site' | 'app';
/** O que a pessoa respondeu sobre a conta no chat do site. */
export type SiteChatAccount = 'client' | 'trial' | 'none';

/** Tipo de conta como a conversa mostra. */
export const SITE_CHAT_ACCOUNT: Record<SiteChatAccount, string> = {
  client: 'Já é cliente',
  trial: 'No teste grátis',
  none: 'Ainda não é cliente',
};

/** Ícone de cada canal: um mapa só de nomes de ícone, conferido pela varredura do mapa de ícones. */
const CHANNEL_ICON: Record<SupportChannelKey, IconName> = {
  WHATSAPP: 'comment-alt',
  SITE: 'globe',
  APP: 'desktop',
};

/** Canal da conversa como a lista e a conversa mostram (ícone e nome). */
export const CHANNELS: Record<SupportChannelKey, { label: string; icon: (typeof CHANNEL_ICON)[SupportChannelKey] }> = {
  WHATSAPP: { label: 'WhatsApp', icon: CHANNEL_ICON.WHATSAPP },
  SITE: { label: 'Site', icon: CHANNEL_ICON.SITE },
  APP: { label: 'App', icon: CHANNEL_ICON.APP },
};

export interface SupportCounts {
  /** Com a equipe, sem ninguém atribuído. */
  waiting: number;
  mine: number;
  unread: number;
  /** O que o item do menu mostra: sem o assistente, também as conversas com mensagem não lida. */
  attention: number;
}

export interface SupportRow {
  id: string;
  channel: SupportChannelKey;
  /** O assistente de IA pode responder neste canal (no chat do site, só com a IA ligada nos ajustes do chat). */
  assistant?: boolean;
  title: string;
  phone: string | null;
  username: string | null;
  /** E-mail do contato; no chat do site, o informado pelo visitante (sem confirmação), no lugar do celular. */
  email?: string | null;
  preview: string | null;
  direction: 'IN' | 'OUT' | null;
  lastMessageAt: string | null;
  unread: number;
  mode: SupportMode;
  waiting: boolean;
  assignee: { id: string; name: string } | null;
  windowOpen: boolean;
  verified: boolean;
  /** Escritórios do usuário com o mesmo celular (pista, sem confirmar a identidade). */
  tenants: string[];
  /** Quem é só cliente do portal desses escritórios. */
  portal: string[];
  rating: number | null;
  closed: boolean;
  hasInbound: boolean;
}

export interface MediaRule { label: string; maxMb: number; accept: string }

export interface SupportDetail extends SupportRow {
  contact: {
    id: string;
    name: string | null;
    nameSource: 'MANUAL' | 'USER' | 'SIGNUP' | 'WHATSAPP' | null;
    saved: string | null;
    profileName: string | null;
    number: string | null;
    phone: string | null;
    bsuid: string | null;
    username: string | null;
    email: string | null;
  } | null;
  user: {
    id: string;
    name: string;
    email: string;
    active: boolean;
    phoneVerified: boolean;
    link: 'PHONE_MATCH' | 'VERIFIED' | 'APP' | null;
    tenants: { id: string; name: string | null; status: string | null; profile: string; isAdmin: boolean; portal: boolean }[];
  } | null;
  verifiedUser: { id: string; name: string; email: string; at: string } | null;
  windowEndsAt: string | null;
  handoffReason: string | null;
  handoffAt: string | null;
  openedAt: string | null;
  closedAt: string | null;
  awaitingRating: boolean;
  ratingComment: string | null;
  channelReady: boolean;
  channelReason: string | null;
  replyBlocked: string | null;
  /** O que o canal aceita: no chat do site, só texto (sem janela, modelos, botões, arquivos nem o assistente de IA). */
  capabilities: { windowHours: number | null; templates: boolean; buttons: boolean; media: Partial<Record<MediaType, MediaRule>>; maxText: number; assistant?: boolean };
  /**
   * Só no chat do site: a página em que a conversa começou, se a pessoa está com o chat aberto (últimos 2 min), a origem
   * (o site ou o chat dentro do app), o tipo de conta informado na conversa guiada do site e o telefone informado
   * (E.164, só dígitos). Servidores anteriores mandam só `page` e `present`.
   */
  site?: { page: string | null; present: boolean; source?: SiteChatSource; account?: SiteChatAccount | null; phone?: string | null } | null;
}

export interface ItemMedia {
  type: MediaType | 'sticker' | 'location';
  mime?: string | null;
  name?: string | null;
  size?: number | null;
  voice?: boolean;
  url: string | null;
  error?: string | null;
}

interface ItemBase { key: string; at: string; seq: string }

export interface InItem extends ItemBase {
  kind: 'in';
  id: string;
  type: string;
  typeLabel: string | null;
  text: string | null;
  media: ItemMedia | null;
  /** Resposta tocando um botão (de modelo, de mensagem com botões ou da lista). */
  interactive: { id: string | null; title: string | null } | null;
  /** Mensagem que o canal não repassa: o que ela era e por que o conteúdo não aparece. */
  unsupported?: { label: string; text: string } | null;
  intent: string | null;
}

export interface OutItem extends ItemBase {
  kind: 'out';
  id: string;
  type: string;
  typeLabel: string | null;
  text: string | null;
  media: ItemMedia | null;
  author: 'TEAM' | 'AI' | 'SYSTEM';
  label: string;
  template: string | null;
  interactive: OutInteractive | null;
  status: 'queued' | 'accepted' | 'sent' | 'delivered' | 'read' | 'failed' | null;
  statusLabel: string | null;
  error: string | null;
  pricing: { category: string | null; billable: boolean | null } | null;
}

/**
 * Botão de uma mensagem enviada. Nas com botões e na lista, `id` e o título (a pessoa toca no WhatsApp); no modelo,
 * `kind`: url (link já completo), phone, copy (código do cupom), reply (resposta rápida).
 */
export interface OutButton { id?: string; title: string; kind?: 'url' | 'phone' | 'copy' | 'reply' | 'other'; url?: string; phone?: string; code?: string }

export interface OutInteractive {
  type: 'button' | 'list' | 'template';
  buttons?: OutButton[];
  /** Lista: o texto do botão que abre as opções. */
  button?: string;
  rows?: { id: string; title: string; description?: string }[];
  /** Modelo: arquivo do cabeçalho (image, video, document, location) e rodapé. */
  media?: string;
  footer?: string;
}

export interface EventItem extends ItemBase { kind: 'event'; action: string; text: string }

export type SupportItem = InItem | OutItem | EventItem;

export interface SupportThread {
  conversation: SupportDetail;
  counts: SupportCounts;
  items: SupportItem[];
  hasMore: boolean;
  /** Mandar de volta na próxima atualização (`after` + `since`): traz as mensagens já mostradas que mudaram. */
  since?: string;
  /** Só com `after` e `since`: mensagens já mostradas que mudaram (✓✓, falha, arquivo que terminou de baixar). */
  updates?: (InItem | OutItem)[];
}

export interface QuickReply { shortcut: string; text: string }

export interface SupportList {
  conversations: SupportRow[];
  more: boolean;
  counts: SupportCounts;
  quickReplies: QuickReply[];
  hours: string;
  channel: { ready: boolean; reason: string | null };
  /** Situação do assistente de IA (sem a fase 2 no servidor, não vem). */
  assistant?: AssistantStatus;
  /** Mensagens automáticas ligadas e prontas (sem a fase 3 no servidor, não vem). */
  outreach?: { enabled: boolean; active: boolean };
}

export type AssistantEffort = 'low' | 'medium' | 'high';

/** Provedor do assistente, sempre pela chave de API (as assinaturas Claude e ChatGPT não atendem outras pessoas). */
export type AssistantProvider = 'anthropic' | 'openai';

export interface AssistantStatus {
  enabled: boolean;
  /** Chave de API, integração ligada e WhatsApp pronto. */
  ready: boolean;
  issues: string[];
  /** Ligado e pronto, mas com o teto do dia atingido. */
  paused: boolean;
  active: boolean;
  provider?: AssistantProvider;
  providerLabel?: string;
  model: string;
  modelLabel: string;
  effort: AssistantEffort;
  dailyBudgetUsd: number;
  spentToday: number;
}

export interface AssistantStats {
  days: number;
  today: number;
  cost: number;
  calls: number;
  discarded: number;
  errors: number;
  cacheReadShare: number | null;
  closed: number;
  resolvedWithoutTeam: number;
  resolutionConfirmed: number;
  resolutionPresumed: number;
  reopened: number;
  ratingAverage: number | null;
  ratings: number;
  ratingsHigh: number;
  costPerClosed: number | null;
  costPerResolved: number | null;
  pricesCheckedAt: string;
}

export interface AssistantView {
  settings: { enabled: boolean; provider?: AssistantProvider; model: string | null; effort: AssistantEffort; dailyBudgetUsd: number; instructions: string };
  status: AssistantStatus;
  stats: AssistantStats;
  reference: { pages: number; areas: number; generatedAt: string | null; tokens: number | null; mode: 'none' | 'inline' | 'map'; promptVersion: number };
  integrationModel: string;
  models: { id: string; label: string; efforts: AssistantEffort[] }[];
  /** Cada provedor com os modelos dele e o padrão (o da integração, na Anthropic; o recomendado, na OpenAI). */
  providers?: { id: AssistantProvider; label: string; integration: string; defaultModel: string; models: { id: string; label: string; efforts: AssistantEffort[] }[] }[];
  efforts: { id: AssistantEffort; label: string }[];
  defaults: { effort: AssistantEffort; dailyBudgetUsd: number };
  maxInstructions: number;
  pricesCheckedAt: string;
  openaiPricesCheckedAt?: string;
}

export interface AgendaContact {
  number: string | null;
  bsuid: string | null;
  phone: string | null;
  name: string;
  detail: string;
  source: 'MANUAL' | 'USER' | 'SIGNUP' | 'WHATSAPP';
  conversationId: string | null;
}

export interface Agenda { contacts: AgendaContact[]; more: boolean; typed: { number: string; phone: string } | null }

export interface TemplateField {
  key: string;
  component: 'header' | 'body' | 'button';
  label: string;
  hint: string;
  value: string;
  /** Informação do campo (nome, cupom…): a mesma em mais de um lugar aparece uma vez na tela. */
  variable?: string | null;
  /** url: final do link; copy_code: cupom do botão Copiar código. */
  kind?: string | null;
}

export interface PreviewButton { type: string; text: string; url?: string }

export interface TemplatePreview { header: string | null; media?: string | null; body: string; footer: string | null; buttons: PreviewButton[] }

export interface SendableTemplate {
  id: string;
  name: string;
  language: string;
  category: string;
  categoryLabel: string;
  preview: TemplatePreview;
  fields: TemplateField[];
  blocked: string | null;
}

/**
 * Chat do site: ligado, a agenda da equipe (dias de 1 = segunda a 7 = domingo, HH:MM), as respostas com IA no site
 * (`assistant`), o chat também dentro do app (`app`), se está no horário agora e se o assistente de IA está ativo (a IA
 * no site também depende dele).
 */
export interface SiteChatSettings {
  enabled: boolean;
  days: number[];
  start: string;
  end: string;
  timezone: string;
  assistant: boolean;
  online: boolean;
  /** Atendimento › Assistente de IA ligado, pronto e dentro do teto do dia. */
  assistantActive?: boolean;
  /** O mesmo chat dentro do app (o ícone no canto), só com o chat do site ligado. Servidores anteriores não mandam. */
  app?: boolean;
}

export interface SupportSettings {
  hours: string;
  defaultHours: string;
  retentionDays: number;
  supportEmail: string;
  /** Sem o chat do site no servidor, não vem. */
  siteChat?: SiteChatSettings;
}

/** Selo de quem atende, como na lista do Atendimento. */
export function modeBadge(c: Pick<SupportRow, 'mode' | 'assignee' | 'waiting'>, me: string, assistantActive = false): { label: string; tone: BadgeTone } {
  if (c.mode === 'AI') return assistantActive ? { label: 'Assistente de IA', tone: 'primary' } : { label: 'Automático', tone: 'neutral' };
  if (!c.assignee) return { label: 'Aguardando a equipe', tone: 'warning' };
  return c.assignee.id === me ? { label: 'Com você', tone: 'success' } : { label: `Equipe: ${c.assignee.name}`, tone: 'info' };
}

const TZ = 'America/Sao_Paulo';
const DAY = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' });
const WEEKDAY = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, weekday: 'long' });
const TIME = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });

/** Dia como o WhatsApp mostra: "Hoje", "Ontem", o dia da semana até 6 dias atrás e, antes disso, a data. */
export function chatDay(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return '';
  const date = DAY.format(new Date(iso));
  const ago = Array.from({ length: 7 }, (_, n) => DAY.format(new Date(now.getTime() - n * 86400000))).indexOf(date);
  if (ago === 0) return 'Hoje';
  if (ago === 1) return 'Ontem';
  if (ago > 1) {
    const weekday = WEEKDAY.format(new Date(iso));
    return weekday.charAt(0).toUpperCase() + weekday.slice(1);
  }
  return date;
}

export const chatTime = (iso: string | null | undefined) => (iso ? TIME.format(new Date(iso)) : '');
export const sameDay = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && DAY.format(new Date(a)) === DAY.format(new Date(b));

/** Hora para hoje; antes, "Ontem", o dia da semana ou a data (lista de conversas). */
export const listWhen = (iso: string | null | undefined) => (chatDay(iso) === 'Hoje' ? chatTime(iso) : chatDay(iso));

/** Primeiro nome para as respostas rápidas ({nome}): nunca o número, o nome de usuário nem o e-mail. */
export function firstName(title: string): string | null {
  const t = title.trim();
  if (!t || t.startsWith('+') || t.includes('@') || t === 'Sem número') return null;
  return t.split(/\s+/)[0] ?? null;
}

/** Nome para as iniciais do avatar: sem nome (só o número ou o usuário), o avatar genérico. */
export const avatarName = (title: string) => (firstName(title) ? title : null);

/** Endereço do arquivo da mensagem (rota da API com a sessão do painel). */
export const fileUrl = (url: string, download = false) => `/api/v1${url}${download ? '?download=1' : ''}`;

// ---------------------------------------------------------------- mensagens automáticas (jornadas)

export interface OutreachStats { sent: number; delivered: number; read: number; replied: number; failed: number; skipped: number }

export interface OutreachJourney {
  key: string;
  label: string;
  group: 'account' | 'marketing';
  purpose: 'ACCOUNT' | 'MARKETING';
  category: 'UTILITY' | 'MARKETING';
  description: string;
  audience: string;
  enabled: boolean;
  /** Dias da jornada (antes do vencimento, depois do cadastro…); null quando ela não tem dias. */
  days: number[] | null;
  defaultDays: number[] | null;
  daysLabel: string | null;
  daysMax: number | null;
  templateName: string;
  /** Modelo na conta (null: ainda não criado). */
  template: { status: string; statusLabel: string; category: string; categoryLabel: string; preview: { header: string | null; media: string | null; body: string; footer: string | null; buttons: { type: string; text: string; url?: string }[] } } | null;
  stats: OutreachStats;
}

export interface OutreachSettingsDto { enabled: boolean; startHour: number; endHour: number; sundays: boolean; dailyLimit: number; marketingEveryDays: number }

export interface OutreachView {
  settings: OutreachSettingsDto;
  status: { enabled: boolean; ready: boolean; issues: string[]; active: boolean; inWindow: boolean; window: string };
  groups: { key: 'account' | 'marketing'; label: string }[];
  journeys: OutreachJourney[];
  consents: { account: number; marketing: number };
  dunning: { enabled: boolean; overdueNoticeDays: number[]; suspendAfterDays: number };
  defaults: Omit<OutreachSettingsDto, 'enabled'>;
  texts: Record<'ACCOUNT' | 'MARKETING', { label: string; text: string }>;
}

export type OutreachSendStatus = 'sent' | 'delivered' | 'read' | 'failed' | 'skipped';

export interface OutreachSend {
  id: string;
  journey: string;
  journeyLabel: string;
  category: 'UTILITY' | 'MARKETING';
  at: string;
  person: string | null;
  phone: string;
  tenant: string | null;
  status: OutreachSendStatus;
  reason: string | null;
  reply: 'email' | 'paid' | 'team' | 'stop' | 'more' | 'text' | 'reply' | null;
  repliedAt: string | null;
  conversationId: string | null;
}
