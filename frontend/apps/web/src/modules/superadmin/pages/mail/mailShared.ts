import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useToast, type BadgeTone } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';

export type Kind = 'BOUNCE' | 'AUTO_REPLY' | 'SUPPORT' | 'OTHER';
export interface Address { name: string; address: string }
export interface Folder { path: string; label: string; total: number; unread: number }
export interface MailRow { uid: number; date: string | null; unseen: boolean; flagged: boolean; subject: string | null; from: Address | null; to: Address[]; hasAttachments: boolean; kind: Kind | null }
export interface MailboxPage { folder: string; folders: Folder[]; data: MailRow[]; page: number; pageSize: number; total: number }
export interface Message {
  uid: number; folder: string; date: string | null; subject: string | null; from: Address | null; to: Address[]; cc: Address[]; replyTo: Address[];
  attachments: { id: string; filename: string | null; contentType: string; size: number }[];
  text: string; html: string; kind: Kind | null;
  bounce: { email: string | null; status: string | null; detail: string | null } | null;
  conversationId: string | null;
}
export interface Signature { id: string; name: string; html: string; default: boolean }
export interface Template { id: string; name: string; subject: string; html: string }
export interface Library { signatures: Signature[]; templates: Template[] }
export type MailAction = 'read' | 'unread' | 'flag' | 'unflag' | 'inbox' | 'spam' | 'trash' | 'delete';

export const MAIL_KEY = ['sa', 'email', 'mailbox'] as const;
export const LIBRARY_KEY = ['sa', 'email', 'library'] as const;

export const KIND: Record<Kind, { label: string; tone: BadgeTone } | null> = {
  BOUNCE: { label: 'Devolução', tone: 'danger' },
  AUTO_REPLY: { label: 'Automática', tone: 'neutral' },
  SUPPORT: { label: 'Atendimento', tone: 'info' },
  OTHER: null,
};

export const who = (a: Address | null | undefined) => (a ? a.name.trim() || a.address : 'Sem remetente');
export const addrList = (list: Address[]) => list.map((a) => (a.name.trim() ? `${a.name} <${a.address}>` : a.address)).join(', ');
const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
/** Endereços digitados (vírgula, ponto e vírgula ou espaço; aceita "Nome <email>"). */
export function parseAddresses(value: string): { valid: string[]; invalid: string[] } {
  const parts = value.split(/[,;\n]+/).map((p) => p.trim()).filter(Boolean);
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const p of parts) {
    const m = p.match(/<([^>]+)>/);
    const email = (m ? m[1] : p).trim().toLowerCase();
    if (EMAIL_RE.test(email)) { if (!valid.includes(email)) valid.push(email); } else invalid.push(p);
  }
  return { valid, invalid };
}

/** Data curta da lista: hora para hoje, dia e mês no ano, data completa antes disso. */
export function listDate(v: string | null): string {
  if (!v) return '';
  const d = new Date(v);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '');
  return d.toLocaleDateString('pt-BR');
}

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

export function useLibrary() {
  return useQuery({ queryKey: LIBRARY_KEY, queryFn: ({ signal }) => api.get<Library>('/superadmin/email/library', undefined, { signal }), staleTime: 5 * 60_000 });
}

const ACTION_DONE: Record<MailAction, (n: number) => string> = {
  read: (n) => (n === 1 ? 'Marcada como lida.' : `${n} marcadas como lidas.`),
  unread: (n) => (n === 1 ? 'Marcada como não lida.' : `${n} marcadas como não lidas.`),
  flag: (n) => (n === 1 ? 'Sinalizada.' : `${n} sinalizadas.`),
  unflag: (n) => (n === 1 ? 'Sinal removido.' : `${n} sem sinal.`),
  inbox: (n) => (n === 1 ? 'Movida para a Entrada.' : `${n} movidas para a Entrada.`),
  spam: (n) => (n === 1 ? 'Movida para o Spam.' : `${n} movidas para o Spam.`),
  trash: (n) => (n === 1 ? 'Movida para a Lixeira.' : `${n} movidas para a Lixeira.`),
  delete: (n) => (n === 1 ? 'Excluída de vez.' : `${n} excluídas de vez.`),
};

export function useMailAction(onDone?: (action: MailAction, uids: number[]) => void) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (v: { folder: string; uids: number[]; action: MailAction }) => api.post<{ ok: boolean; count: number }>('/superadmin/email/mailbox/actions', v),
    onSuccess: (_r, v) => {
      toast.success(ACTION_DONE[v.action](v.uids.length));
      void qc.invalidateQueries({ queryKey: MAIL_KEY });
      onDone?.(v.action, v.uids);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

/** Arquivo em base64 (sem o prefixo `data:`), para o envio pela Mail API. */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
