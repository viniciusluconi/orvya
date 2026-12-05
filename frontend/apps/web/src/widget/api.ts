// Cliente da API pública do widget (/api/v1/widget/*): o token da caixa em X-Website-Token e o do visitante em
// X-Widget-Token. Sem cookie nem CSRF: a página do widget é do próprio Orvya, embutida em iframe nos sites.

export type FieldMode = 'off' | 'optional' | 'required';

export interface PublicInbox {
  name: string;
  color: string;
  position: 'left' | 'right';
  launcher: 'standard' | 'expanded_bubble';
  launcherTitle: string;
  welcomeTitle: string;
  welcomeTagline: string;
  greeting: string | null;
  replyTime: string;
  replyTimeLabel: string;
  online: boolean;
  awayMessage: string | null;
  preChat: { enabled: boolean; message: string; name: FieldMode; email: FieldMode; phone: FieldMode };
  csat: boolean;
  attachments: boolean;
  endConversation: boolean;
  hmacMandatory: boolean;
  maxText: number;
  maxUpload: number;
  captain: boolean;
}

export interface Visitor {
  token: string;
  name: string | null;
  email: string | null;
  identified: boolean;
}

export interface WidgetFile {
  type: string;
  name: string;
  mime: string | null;
  size: number | null;
}

export interface WidgetMessage {
  id: string;
  seq: string;
  direction: 'IN' | 'OUT';
  author: 'CONTACT' | 'TEAM' | 'AI' | 'SYSTEM' | string;
  senderName: string | null;
  type: string;
  text: string | null;
  file: WidgetFile | null;
  interactive: { type: 'button' | 'list'; buttons?: { id: string; title: string }[]; button?: string; rows?: { id: string; title: string; description?: string }[] } | null;
  /** Reações (05/12/2026): um emoji por lado. */
  reactions?: { visitor?: string; team?: string } | null;
  status: string;
  at: string;
}

export interface WidgetConversation {
  status: 'open' | 'resolved';
  typing: boolean;
  online: boolean;
  ratingRequested: boolean;
  rating: number | null;
  messages: WidgetMessage[];
}

export interface WidgetState {
  inbox?: PublicInbox;
  visitor?: Visitor | null;
  conversation?: WidgetConversation | null;
}

export class WidgetError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

const GENERIC = 'Não foi possível concluir. Tente de novo.';

export class WidgetApi {
  constructor(public websiteToken: string, public token: string | null) {}

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'X-Website-Token': this.websiteToken, Accept: 'application/json' };
    if (this.token) h['X-Widget-Token'] = this.token;
    return h;
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers = this.headers();
    let payload: BodyInit | undefined;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    let res: Response;
    try {
      res = await fetch(`/api/v1/widget/${path}`, { method, headers, body: payload, credentials: 'omit' });
    } catch {
      throw new WidgetError(0, 'Sem conexão. Verifique a internet e tente de novo.');
    }
    if (res.status === 204) return undefined as T;
    let data: { error?: { message?: string; code?: string } } | undefined;
    try {
      data = await res.json();
    } catch {
      data = undefined;
    }
    if (!res.ok) throw new WidgetError(res.status, data?.error?.message ?? (res.status === 413 ? 'O arquivo é grande demais.' : GENERIC), data?.error?.code);
    return data as T;
  }

  config = () => this.request<Required<WidgetState>>('POST', 'config', {});
  poll = (after: string) => this.request<{ conversation: WidgetConversation | null }>('GET', `messages?after=${encodeURIComponent(after)}`);
  send = (body: { text?: string; replyId?: string; page?: string | null; locale?: string | null; contact?: Record<string, string | null> | null }) =>
    this.request<{ visitor: Visitor; conversation: WidgetConversation }>('POST', 'messages', body);
  upload = (file: File, caption?: string) => {
    const form = new FormData();
    form.append('file', file);
    if (caption) form.append('caption', caption);
    return this.request<{ visitor: Visitor; conversation: WidgetConversation }>('POST', 'files', form);
  };
  setUser = (body: { identifier: string; identifierHash?: string | null; name?: string | null; email?: string | null; phone?: string | null; customAttributes?: Record<string, unknown> | null }) =>
    this.request<{ visitor: Visitor; conversation: WidgetConversation | null }>('POST', 'contact', body);
  contact = (body: { name?: string | null; email?: string | null; phone?: string | null }) => this.request<{ visitor: Visitor }>('PATCH', 'contact', body);
  typing = (typing: boolean) => this.request<void>('POST', 'typing', { typing });
  seen = () => this.request<void>('POST', 'seen', {});
  react = (messageId: string, emoji: string | null) => this.request<{ reactions: WidgetMessage['reactions'] }>('POST', 'reactions', { messageId, emoji });
  end = () => this.request<{ conversation: WidgetConversation }>('POST', 'end', {});
  transcript = () => this.request<void>('POST', 'transcript', {});

  /** Arquivo da conversa como blob (a imagem e o download pedem os dois tokens no cabeçalho). */
  async file(id: string): Promise<Blob> {
    const res = await fetch(`/api/v1/widget/files/${encodeURIComponent(id)}`, { headers: this.headers(), credentials: 'omit' });
    if (!res.ok) throw new WidgetError(res.status, 'Arquivo indisponível.');
    return res.blob();
  }

  streamUrl(): string | null {
    if (!this.token) return null;
    return `/api/v1/widget/stream?${new URLSearchParams({ websiteToken: this.websiteToken, token: this.token })}`;
  }
}

/** Junta as mensagens novas às que a tela já tem (por id), em ordem de `seq`. */
export function mergeMessages(current: WidgetMessage[], incoming: WidgetMessage[]): WidgetMessage[] {
  const byId = new Map(current.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => (BigInt(a.seq) < BigInt(b.seq) ? -1 : BigInt(a.seq) > BigInt(b.seq) ? 1 : 0));
}
