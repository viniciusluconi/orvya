import { useQuery } from '@tanstack/react-query';
import type { PublicationSuggestion } from '@orvya/shared';
import { api } from '@/lib/api';

/** Conta de IA do escritório: o Captain (a IA do Orvya), o ChatGPT pela assinatura ou o Claude por chave de API. */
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
  features: Record<CaptainFeature, boolean>;
  members: 'ALL' | 'ADMINS';
  monthlyActionLimit: number | null;
  ready: boolean;
  captainReady: boolean;
  claude: { connected: boolean; last4: string | null; checkedAt: string | null };
  chatgpt: { available: boolean; connected: boolean; email: string | null; plan: string | null; connectedBy: string | null; connectedAt: string | null };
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

export interface CopilotProposal {
  type: 'DEADLINE';
  title: string;
  dueDate: string;
  matterId: string | null;
  matterTitle: string | null;
  description: string | null;
}

export const PROVIDER_LABEL: Record<CaptainProvider, string> = { CAPTAIN: 'Captain', CHATGPT: 'ChatGPT', CLAUDE: 'Claude' };

export const LEVEL_LABEL = { ALTA: 'Alta', MEDIA: 'Média', BAIXA: 'Baixa' } as const;

export const STATUS_KEY = ['captain', 'status'] as const;

/** Situação do Captain para quem está no app (botões, gaveta do Copilot). */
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
