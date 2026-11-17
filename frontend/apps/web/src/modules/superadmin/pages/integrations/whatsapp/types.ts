// Tipos da API da integração WhatsApp (Super Admin › Integrações › WhatsApp).
import type { BadgeTone } from '@orvya/ui';
import type { TemplatePreview } from '../../support/types';

export type WhatsAppField = 'token' | 'wabaId' | 'phoneNumberId' | 'appId' | 'appSecret' | 'verifyToken' | 'apiVersion';
export type FieldSource = 'env' | 'db' | 'default' | null;

export interface WhatsAppConfig {
  enabled: boolean;
  configured: boolean;
  ready: boolean;
  apiVersion: string;
  defaultVersion: string;
  /** Segredos chegam só mascarados ("Definido no servidor" quando vêm do .env). */
  fields: Record<WhatsAppField, { source: FieldSource; env: string; masked?: string | null; value?: string | null }>;
  appReady: boolean;
  webhookUrl: string;
  lastTest: { ok: boolean; at: string; error?: string | null; detail?: string | null } | null;
}

export type WebhookMode = 'phone' | 'waba' | 'app';

export interface WhatsAppNumber {
  id: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  qualityRating: string | null;
  nameStatus: string | null;
  status: string | null;
  codeVerificationStatus: string | null;
  messagingLimit: string | null;
  accountMode: string | null;
  healthStatus: string | null;
  webhookOverride: string | null;
  /** Falta o registro na Cloud API (com o PIN). Uma API anterior não envia: vale a situação diferente de Conectado. */
  needsRegistration?: boolean;
  inUse: boolean;
}

export interface WhatsAppOverview {
  configured: boolean;
  enabled: boolean;
  appReady: boolean;
  apiVersion: string;
  snapshot: { fetchedAt: string | null; error: string | null; stale: boolean; events: { at: string | null }[]; templatesSyncedAt: string | null };
  account: { id: string | null; name: string | null; reviewStatus: string | null; businessVerification: string | null; health: string | null; messagingLimit: string | null; currency: string | null } | null;
  verificationPending: boolean;
  token: { valid: boolean; expiresAt: number | null; scopesMissing: string[]; error: string | null } | null;
  numbers: WhatsAppNumber[];
  webhook: {
    url: string;
    verifyTokenMasked: string | null;
    subscribed: boolean | null;
    wabaOverride: string | null;
    phoneOverride: string | null;
    pointsHere: boolean;
    lastAt: string | null;
    lastField: string | null;
    failures: { at: string; field: string | null; wamid: string | null; error: string }[];
    fields: string[];
    modes: WebhookMode[];
  };
  templates: { approved: number; pending: number; total: number };
  steps: { credentials: boolean; tested: boolean; connected: boolean; webhook: boolean; templates: boolean };
}

export type TemplateCategory = 'UTILITY' | 'AUTHENTICATION' | 'MARKETING';

/** reply: resposta rápida; url: link fixo (https); copy_code: copia o cupom (só Marketing, texto fixo da Meta). */
export interface TemplateFormButton { type: 'reply' | 'url' | 'copy_code'; text: string; url?: string }

export interface TemplateForm {
  name: string;
  language: string;
  category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
  header: string;
  body: string;
  footer: string;
  buttons: TemplateFormButton[];
  securityRecommendation?: boolean;
  codeExpirationMinutes?: number;
  buttonText?: string;
}

export interface WhatsAppTemplateRow {
  id: string;
  metaId: string | null;
  name: string;
  language: string;
  languageLabel: string;
  category: TemplateCategory;
  categoryLabel: string;
  status: string;
  statusLabel: string;
  quality: string | null;
  qualityLabel: string | null;
  rejectedReason: string | null;
  statusDetail: string | null;
  preview: TemplatePreview;
  parameters: { key: string; component: string; label: string }[];
  /** Montado pelo editor; null quando o modelo usa o que o editor não monta (mídia, outro link). */
  form: TemplateForm | null;
  editable: boolean;
  deletable: boolean;
  sendable: boolean;
  updatedAt: string | null;
}

export interface TemplateCatalog {
  templates: WhatsAppTemplateRow[];
  languages: { value: string; label: string }[];
  categories: { value: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION'; label: string }[];
  variables: { key: string; label: string; example: string }[];
  recommended: RecommendedTemplate[];
  syncedAt: string | null;
}

export interface RecommendedTemplate {
  name: string;
  label: string;
  /** support e campaign: a equipe envia; account e marketing: mensagens automáticas (sem a fase 3 no servidor, não vem). */
  group?: 'support' | 'account' | 'marketing' | 'campaign';
  groupLabel?: string;
  journey?: string | null;
  category: string;
  categoryLabel?: string;
  /** Cabeçalho de texto (os de campanha levam o nome da campanha). */
  header?: string | null;
  body: string;
  footer: string;
  buttons: string[];
  buttonList?: { type: 'reply' | 'url' | 'copy_code'; text: string; url?: string }[];
  exists: boolean;
}

export const TEMPLATE_TONE: Record<string, BadgeTone> = {
  APPROVED: 'success', PENDING: 'warning', IN_APPEAL: 'warning', REJECTED: 'danger', PAUSED: 'warning', DISABLED: 'danger',
  LIMIT_EXCEEDED: 'danger', LOCKED: 'danger', ARCHIVED: 'neutral', PENDING_DELETION: 'neutral', DELETED: 'neutral',
};

export const QUALITY: Record<string, { label: string; tone: BadgeTone }> = {
  GREEN: { label: 'Alta', tone: 'success' }, YELLOW: { label: 'Média', tone: 'warning' }, RED: { label: 'Baixa', tone: 'danger' }, UNKNOWN: { label: 'Sem avaliação', tone: 'neutral' },
};

export const NUMBER_STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  CONNECTED: { label: 'Conectado', tone: 'success' }, PENDING: { label: 'Pendente', tone: 'warning' }, OFFLINE: { label: 'Fora do ar', tone: 'danger' },
  FLAGGED: { label: 'Sinalizado', tone: 'warning' }, RESTRICTED: { label: 'Restrito', tone: 'warning' }, BANNED: { label: 'Banido', tone: 'danger' },
  DISCONNECTED: { label: 'Desconectado', tone: 'danger' }, UNVERIFIED: { label: 'Não verificado', tone: 'warning' }, MIGRATED: { label: 'Migrado', tone: 'neutral' },
};

export const VERIFICATION: Record<string, string> = {
  VERIFIED: 'Verificada', NOT_VERIFIED: 'Não verificada', PENDING: 'Em análise', PENDING_SUBMISSION: 'Envio pendente', REJECTED: 'Recusada', FAILED: 'Falhou', EXPIRED: 'Expirada', REVOKED: 'Revogada',
};
export const REVIEW: Record<string, string> = { APPROVED: 'Aprovada', PENDING: 'Em análise', REJECTED: 'Recusada', DEFERRED: 'Adiada' };
export const HEALTH: Record<string, { label: string; tone: BadgeTone }> = { AVAILABLE: { label: 'Pode enviar', tone: 'success' }, LIMITED: { label: 'Limitada', tone: 'warning' }, BLOCKED: { label: 'Bloqueada', tone: 'danger' } };

/** Limite de envio da Meta (pessoas diferentes por 24 h) em português. */
export function tierLabel(tier: string | null | undefined): string {
  const t = String(tier ?? '').toUpperCase();
  if (!t) return '—';
  if (t === 'TIER_UNLIMITED' || t === 'UNLIMITED') return 'Sem limite';
  const m = /(\d+)(K)?$/.exec(t.replace('TIER_', ''));
  if (!m) return t;
  const n = Number(m[1]) * (m[2] ? 1000 : 1);
  return `${n.toLocaleString('pt-BR')} pessoas por dia`;
}

export const WEBHOOK_MODE_LABEL: Record<WebhookMode, { label: string; description: string }> = {
  waba: { label: 'Na conta WhatsApp Business', description: 'Desvia os eventos desta conta para o Orvya sem mexer no endereço do app. Indicado quando o app é usado por outro sistema.' },
  phone: { label: 'Só no número que envia', description: 'Desvia só os eventos do número do Orvya. Indicado quando a conta WhatsApp Business tem números de outros sistemas.' },
  app: { label: 'No endereço do app', description: 'Muda o endereço do próprio app na Meta: vale para todas as contas do app. Use só com um app exclusivo do Orvya.' },
};
