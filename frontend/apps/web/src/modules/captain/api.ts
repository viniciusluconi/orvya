import { useQuery } from '@tanstack/react-query';
import type { PublicationSuggestion } from '@orvya/shared';
import { api } from '@/lib/api';

/** Conta de IA do escritório: o Amicus (a IA do Orvya), o ChatGPT pela assinatura ou o Claude por chave de API. */
export type CaptainProvider = 'CAPTAIN' | 'CHATGPT' | 'CLAUDE';

export type CaptainFeature = 'editor' | 'publications' | 'matters' | 'copilot';

export interface CaptainStatus {
  available: boolean;
  provider?: CaptainProvider;
  ready?: boolean;
  canUse?: boolean;
  features?: Record<CaptainFeature, boolean>;
  reason?: string | null;
  error?: string | null;
}

export interface CaptainAccountView {
  available: boolean;
  providers: Record<CaptainProvider, boolean>;
  provider: CaptainProvider;
  model: string | null;
  models: Record<CaptainProvider, string[]>;
  /** Inteligência (effort) do Claude do escritório; nula = o padrão do modelo (`defaultEffort`). */
  effort: string | null;
  /** Inteligência que cada conta aceita (o Amicus traz só a escolhida pela plataforma). */
  efforts: Record<CaptainProvider, string[]>;
  defaultEffort: string;
  features: Record<CaptainFeature, boolean>;
  members: 'ALL' | 'ADMINS';
  monthlyActionLimit: number | null;
  ready: boolean;
  captainReady: boolean;
  /** `kind`: como o Claude foi conectado (chave de API do Console ou token do `claude setup-token`). */
  claude: { connected: boolean; last4: string | null; checkedAt: string | null; kind: 'API_KEY' | 'CLAUDE_CODE' | null; codeTokenAvailable: boolean; serverLogin: boolean };
  /** `via`: conectado pelo "Continuar com ChatGPT" (OAUTH) ou pelo login do Codex CLI (CODEX). */
  chatgpt: { available: boolean; codexAvailable: boolean; serverLogin: boolean; via: 'OAUTH' | 'CODEX' | null; connected: boolean; email: string | null; plan: string | null; connectedBy: string | null; connectedAt: string | null };
  usage: { month: string; actions: number; captainActions: number; includedActions: number; extraActions: number; extraActionCents: number };
  lastError: string | null;
  lastErrorAt: string | null;
}

export interface CaptainUsageView {
  month: string;
  byFeature: Partial<Record<'EDITOR' | 'PUBLICATIONS' | 'MATTERS' | 'COPILOT', number>>;
  byUser: { userId: string; name: string; actions: number }[];
  failed: number;
}

export interface PublicationCaptainResult {
  summary: string;
  act: string;
  actLabel: string;
  actDescription: string;
  action: string;
  deadline: { days: number; business: boolean; purpose: string; basis: string } | null;
  hearing: { date: string; time: string | null; kind: string; place: string } | null;
  urgency: 'ALTA' | 'MEDIA' | 'BAIXA';
  attention: string[];
  confidence: 'ALTA' | 'MEDIA' | 'BAIXA';
  suggestions: (PublicationSuggestion & { source?: 'AI' })[];
}

export interface MatterCaptainResult {
  summary: string;
  current: string;
  timeline: { date: string | null; event: string }[];
  nextSteps: string[];
  attention: string[];
}

export interface CaptainTaskResponse<T> {
  result: T;
  notes: string[];
  provider: CaptainProvider;
  model: string;
}

export const PROVIDER_LABEL: Record<CaptainProvider, string> = { CAPTAIN: 'Amicus', CHATGPT: 'ChatGPT', CLAUDE: 'Claude' };

export const LEVEL_LABEL = { ALTA: 'Alta', MEDIA: 'Média', BAIXA: 'Baixa' } as const;

export const STATUS_KEY = ['captain', 'status'] as const;

/** Situação do Amicus para quem está no app (botões e o chat do Amicus). */
export function useCaptainStatus(enabled = true) {
  return useQuery({
    queryKey: STATUS_KEY,
    queryFn: ({ signal }) => api.get<CaptainStatus>('/captain/status', undefined, { signal }),
    staleTime: 60_000,
    retry: false,
    enabled,
  });
}

/** A funcionalidade aparece (disponível e ligada) e pode ser usada agora (conta pronta e permissão)? */
export function useCaptainFeature(feature: CaptainFeature) {
  const q = useCaptainStatus();
  const s = q.data;
  const visible = !!s?.available && !!s.features?.[feature];
  return { visible, usable: visible && !!s?.ready && !!s?.canUse, reason: s?.reason ?? null, status: s };
}
