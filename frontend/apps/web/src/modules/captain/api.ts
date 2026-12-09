import { useQuery } from '@tanstack/react-query';
import type { PublicationSuggestion } from '@orvya/shared';
import { api } from '@/lib/api';

export type CaptainFeature = 'editor' | 'publications' | 'matters' | 'copilot' | 'knowledge';

export interface CaptainStatus {
  available: boolean;
  ready?: boolean;
  canUse?: boolean;
  features?: Record<CaptainFeature, boolean>;
  reason?: string | null;
}

export interface CaptainAccountView {
  available: boolean;
  ready: boolean;
  features: Record<CaptainFeature, boolean>;
  members: 'ALL' | 'ADMINS';
  monthlyActionLimit: number | null;
  usage: {
    month: string;
    actions: number;
    includedActions: number;
    extraActions: number;
    extraActionCents: number;
  };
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
  model: string;
}

export const LEVEL_LABEL = { ALTA: 'Alta', MEDIA: 'Média', BAIXA: 'Baixa' } as const;

export const STATUS_KEY = ['captain', 'status'] as const;

/** Situação do Captain para quem está no app (botões e o chat do Captain). */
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
