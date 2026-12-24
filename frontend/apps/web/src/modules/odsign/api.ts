import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';

/** Integração com o ODSign (assinatura eletrônica): tipos do espelho de envelopes e da conexão (backend `Modules/Odsign`). */

export type EnvelopeStatus =
  'created' | 'sent' | 'delivered' | 'correct' | 'completed' | 'declined' | 'voided' | 'expired';
export type RecipientType = 'signer' | 'in_person_signer' | 'viewer' | 'cc';
export type Channel = 'email' | 'whatsapp' | 'sms';
export type AuthMethod = 'link' | 'signature' | 'email' | 'sms' | 'whatsapp' | 'document' | 'selfie';
export type DocumentKind = 'signed' | 'original' | 'package' | 'final' | 'certificate' | 'timestamp';
/**
 * Recorte da lista (`folder` da API), como as pastas do app do ODSign; na tela, é a situação do filtro (`SITUATIONS`).
 * `deleted` (Excluídos) guarda os envelopes que saíram do Orvya; `action` (à espera do remetente) segue só na API.
 */
export type Folder =
  'all' | 'action' | 'drafts' | 'progress' | 'completed' | 'expiring' | 'closed' | 'deleted';
export type FieldType =
  | 'signature'
  | 'initials'
  | 'date_signed'
  | 'name'
  | 'email'
  | 'company'
  | 'title'
  | 'text'
  | 'number'
  | 'checkbox'
  | 'note';

/** Situação da conexão: conectada, para reconectar, conta parada no ODSign ou desfeita lá. */
export type ConnectionStatus = 'ACTIVE' | 'RECONNECT_REQUIRED' | 'ACCOUNT_INACTIVE' | 'REVOKED';

/** Forma de envio ou de autenticação com a disponibilidade no plano do ODSign e o motivo. */
export interface Availability {
  key: string;
  label: string;
  available: boolean;
  reason: string | null;
}
export interface PlanUsage {
  used: number;
  limit: number | null;
  remaining: number | null;
}

/** Leitura de `GET /api/v1/account` do ODSign guardada na conexão: o plano, o uso do mês e as formas disponíveis. */
export interface OdsignPlan {
  plan: {
    id: number | null;
    name: string | null;
    cycle: string | null;
    free: boolean;
    status: string;
    status_label: string;
    until: string | null;
  };
  usage: Partial<Record<'envelopes' | 'whatsapp' | 'sms' | 'users', PlanUsage>>;
  capabilities: {
    channels?: Availability[];
    auth_methods?: Availability[];
    file_types?: string[];
    max_files?: number;
    max_file_mb?: number;
    /** O pedido inteiro, com todos os arquivos do envelope. */
    max_total_mb?: number;
  };
  features: Partial<
    Record<'signer_attachments' | 'docx_conversion' | 'reminders' | 'templates' | 'access_code', boolean>
  >;
  links: { plan?: string; connected_apps?: string };
  fetchedAt: string | null;
}

export interface OdsignConnection {
  connected: boolean;
  status: ConnectionStatus | null;
  statusLabel: string | null;
  canManage: boolean;
  /** O aplicativo Orvya está configurado no Super Admin (o botão Conectar funciona). */
  oauthAvailable: boolean;
  appUrl: string;
  autoArchive: boolean;
  lastSyncAt: string | null;
  lastWebhookAt: string | null;
  account: { id: string | null; name: string } | null;
  plan: OdsignPlan | null;
  /** Por que a conexão parou (reconectar, conta parada, desfeita no ODSign). */
  reason: string | null;
  /**
   * Conta ODSign criada junto com o cadastro do escritório: PENDING (sendo preparada), EMAIL_TAKEN (o e-mail já tem
   * conta no ODSign e a pessoa conecta pelo consentimento) ou FAILED. Null nas conexões feitas pelo botão Conectar.
   */
  provision?: { status: 'PENDING' | 'EMAIL_TAKEN' | 'FAILED'; reason: string | null; message: string | null } | null;
  /** Só para administradores. */
  connectedAs?: { name: string; email: string | null; role: string | null; roleLabel: string | null } | null;
  connectedBy?: { id: string; name: string } | null;
  connectedAt?: string | null;
  lastWebhookEvent?: string | null;
  lastCheckedAt?: string | null;
  lastError?: string | null;
  scopes?: string[];
  message?: string;
  revokedOnOdsign?: boolean;
}

/** Tentativa do "Conectar com ODSign" (a tela espera por ela). */
export interface OdsignAttempt {
  id: string;
  status: 'PENDING' | 'CONFIRM' | 'CONNECTED' | 'CANCELED' | 'FAILED';
  mode: 'CONNECT' | 'SIGNUP' | 'SWITCH';
  code: string | null;
  message: string | null;
  result: {
    accountName: string | null;
    planName: string | null;
    userName: string | null;
    previousAccountName?: string | null;
  } | null;
}

export interface LinkRef {
  id: string;
  name: string;
}
export interface MatterRef {
  id: string;
  title: string;
  cnjNumber?: string | null;
}

export interface EnvelopeItem {
  id: string;
  odsignId: string;
  subject: string;
  status: EnvelopeStatus;
  statusLabel: string;
  progress: number;
  /** Nome de quem está na vez, `me` quando é o usuário do token no ODSign, ou nulo fora de curso. */
  waitingFor: string | null;
  recipientsText: string;
  senderName: string | null;
  origin: 'ORVYA' | 'ODSIGN';
  createdBy: { id: string; name: string | null } | null;
  contact: LinkRef | null;
  matter: MatterRef | null;
  matterRestricted: boolean;
  signedDocumentId: string | null;
  expiresAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  /** Excluído do Orvya (situação Excluídos): quando e por quem. Na conta ODSign, o envelope continua como está. */
  deletedAt?: string | null;
  deletedBy?: { id: string; name: string | null } | null;
}

/** Resposta da exclusão: `voided` quando o envelope em curso foi anulado no ODSign antes de sair do Orvya. */
export interface EnvelopeDeleteResult {
  ok: true;
  voided: boolean;
  notice: string | null;
}

export interface EnvelopeRecipient {
  id: number | null;
  type: RecipientType;
  typeLabel: string;
  roleName: string | null;
  name: string;
  email: string | null;
  phone: string | null;
  channel: Channel | null;
  authMethod: AuthMethod | null;
  /** Todas as formas de autenticação, na ordem das etapas; só vem quando há mais de uma. */
  authMethods?: AuthMethod[] | null;
  authLabel: string | null;
  requireTaxId: boolean | null;
  taxId: string | null;
  hasAccessCode: boolean;
  whatsappAuth: boolean;
  smsAuth: boolean;
  privateMessage: string | null;
  colorIndex: number | null;
  routingOrder: number;
  status: string | null;
  statusLabel: string | null;
  current: boolean;
  sentAt: string | null;
  deliveredAt: string | null;
  signedAt: string | null;
  declinedAt: string | null;
  declineReason: string | null;
  /** Papel na assinatura (códigos do ODSign), o rótulo de "Outro" e o texto pronto. */
  signAs?: string[];
  signAsLabel?: string | null;
  signAsText?: string | null;
  initials?: boolean;
  initialedAt?: string | null;
  attachmentRequests?: { name: string; help: string | null; required: boolean }[];
  contact: LinkRef | null;
}

export interface Proof {
  status: 'pending' | 'issued' | 'failed' | null;
  issued: boolean;
  issuedAt: string | null;
  lastError: string | null;
  nextAttemptAt: string | null;
  authority: string | null;
  issuerName: string | null;
  serial: string | null;
}

export interface EnvelopeDetail extends EnvelopeItem {
  message: string | null;
  editable: boolean;
  signingOrder: boolean;
  currentRoutingOrder: number;
  sender: { name: string | null; email: string | null };
  folder: string | null;
  voidReason: string | null;
  reminders: { enabled: boolean; delayDays: number | null; frequencyDays: number | null };
  expiration: { enabled: boolean; afterDays: number | null; warnDays: number | null };
  originalSha256: string | null;
  finalSha256: string | null;
  hasFinal: boolean;
  hasCertificate: boolean;
  proofs: { timestamp: Proof | null; seal: Proof | null; package: boolean };
  createdAt: string | null;
  sentAt: string | null;
  voidedAt: string | null;
  declinedAt: string | null;
  documents: {
    id: number | null;
    name: string;
    order: number | null;
    pages: number | null;
    size: number | null;
  }[];
  recipients: EnvelopeRecipient[];
  fields: unknown[];
  signedDocument: { id: string; description: string; fileName: string | null } | null;
  autoArchive: boolean;
  autoArchiveOverride: boolean | null;
  actions: {
    send: boolean;
    resend: boolean;
    void: boolean;
    download: boolean;
    archive: boolean;
    sign: boolean;
    delete?: boolean;
    restore?: boolean;
  };
  appUrl: string;
  stale: boolean;
  staleReason: string | null;
  /** O ODSign respondeu que o envelope não existe na conta conectada (eliminado lá ou de outra conta). */
  missing?: boolean;
  lastSyncedAt: string | null;
  notice?: string;
}

export interface AuditEvent {
  id: number | null;
  action: string | null;
  actionLabel: string | null;
  description: string | null;
  actorName: string | null;
  actorEmail: string | null;
  source: 'web' | 'api' | 'sistema' | null;
  ip: string | null;
  envelopeStatus: string | null;
  documentSha256: string | null;
  createdAt: string | null;
}

/**
 * Contadores das situações, `deleted` (Excluídos) e `unseen`: avisos de envelopes (concluído, recusado, anulado, expirado)
 * que a pessoa não abriu.
 */
export type FolderCounts = Record<Exclude<Folder, 'deleted'>, number> & { deleted?: number; unseen?: number };

/** Destinatário montado na tela de envio (o mesmo formato que a API do Orvya valida). */
export interface RecipientDraft {
  key: string;
  name: string;
  email: string;
  type: RecipientType;
  routingOrder: number | null;
  channel: Channel;
  phone: string;
  /** Formas de autenticação de quem assina, na ordem das etapas (o ODSign aceita várias por pessoa). */
  authMethods: AuthMethod[];
  requireTaxId: boolean;
  whatsappAuth: boolean;
  smsAuth: boolean;
  /** Papel na assinatura (até 3), rubrica em todas as páginas e documentos pedidos a quem assina. */
  signAs: string[];
  signAsLabel: string;
  initials: boolean;
  attachmentRequests: AttachmentRequestDraft[];
  contactId: string | null;
  /** "Adicionar aos contatos": quem ainda não está na agenda do ODSign entra nela no envio. */
  saveContact: boolean;
}

export interface AttachmentRequestDraft {
  key: string;
  name: string;
  help: string;
  required: boolean;
}

export interface FieldDraft {
  key: string;
  recipientIndex: number;
  documentIndex: number;
  type: FieldType;
  page: number;
  x: number;
  y: number;
  width: number | null;
  height: number | null;
  required: boolean;
}

export const ODSIGN_KEY = ['odsign'] as const;
export const CONNECTION_KEY = ['odsign', 'connection'] as const;

/**
 * O módulo só aparece quando a API informa `features.odsign === true`: a chave vem do backend com o módulo (uma API
 * anterior não a envia, e `perms.feature` trataria a ausência como ligada).
 */
export function useOdsignEnabled() {
  return useMe().features?.odsign === true;
}

/** Conexão do escritório. Com `refresh` (as configurações abertas), o backend relê o plano no ODSign, no máximo a cada 5 min. */
export function useOdsignConnection(enabled = true, refresh = false) {
  return useQuery({
    queryKey: CONNECTION_KEY,
    queryFn: ({ signal }) =>
      api.get<OdsignConnection>('/odsign/connection', refresh ? { atualizar: '1' } : undefined, { signal }),
    enabled,
    staleTime: 60_000,
    // Conta ODSign sendo criada pelo cadastro: a tela espera e abre sozinha quando a conexão chega.
    refetchInterval: (q) => (q.state.data?.provision?.status === 'PENDING' ? 5_000 : false),
  });
}

/**
 * Envios parados no ODSign por falta de plano em dia: a conta segue conectada, e só o envio para. Nessa hora ele zera os
 * limites da conta, e um limite 0 não quer dizer "fora do plano".
 */
export const sendingPaused = (plan: OdsignPlan | null | undefined) =>
  !!plan && ['suspended', 'awaiting_plan'].includes(plan.plan.status);

/**
 * Forma (canal ou autenticação) no plano do ODSign: `undefined` sem a leitura do plano ou com os envios parados (quem
 * decide é o ODSign).
 */
export function planAvailability(
  plan: OdsignPlan | null | undefined,
  kind: 'channels' | 'auth_methods',
  key: string,
): Availability | undefined {
  if (sendingPaused(plan)) return undefined;
  return plan?.capabilities?.[kind]?.find((a) => a.key === key);
}

export function useFolderCounts(enabled = true) {
  return useQuery({
    queryKey: ['odsign', 'counts'],
    queryFn: ({ signal }) => api.get<FolderCounts>('/odsign/envelopes/counts', undefined, { signal }),
    enabled,
    refetchInterval: 5 * 60_000,
  });
}

export const envelopePath = (id: string) => `/app/odsign/envelopes/${id}`;

/** Baixa um arquivo do envelope concluído pelo Orvya (o token do ODSign nunca vai ao navegador). */
export const downloadEnvelopeFile = (id: string, kind: DocumentKind, fallback = 'documento.pdf') =>
  api.download(`/odsign/envelopes/${id}/documents/${kind}`, undefined, fallback);
