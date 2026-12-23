import { useQuery } from '@tanstack/react-query';
import type { PublicationSuggestion } from '@orvya/shared';
import { api } from '@/lib/api';

export type CaptainFeature =
  'editor' | 'publications' | 'matters' | 'copilot' | 'knowledge' | 'research' | 'triage';

/**
 * Créditos do Assistente no mês: os do plano (ou o teto do escritório, se for menor), os gastos e o que sobra. `low` a
 * partir de 20% do total; `blocked` quando zerou e o Assistente para até o mês seguinte.
 */
export interface CaptainCredits {
  total: number;
  used: number;
  left: number;
  low: boolean;
  blocked: boolean;
}

export interface CaptainStatus {
  available: boolean;
  ready?: boolean;
  canUse?: boolean;
  features?: Record<CaptainFeature, boolean>;
  credits?: CaptainCredits;
  /** A triagem automática das publicações parou até o mês seguinte: acabou a parte dos créditos que ela pode usar. */
  triagePaused?: boolean;
  reason?: string | null;
}

/** Créditos para ler: inteiros sem casas, frações com uma casa ("12", "3,5"), arredondando para baixo. */
export function formatCredits(value: number) {
  return (Math.floor(value * 10) / 10).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
}

export interface CaptainAccountView {
  available: boolean;
  ready: boolean;
  features: Record<CaptainFeature, boolean>;
  members: 'ALL' | 'ADMINS';
  /** Teto do próprio escritório, em créditos por mês (null: só os do plano). */
  monthlyCreditLimit: number | null;
  triagePaused?: boolean;
  usage: CaptainCredits & {
    month: string;
    /** Respostas do mês. */
    actions: number;
    /** Créditos do plano, antes do teto do escritório. */
    planCredits: number;
  };
}

export interface CaptainUsageView {
  month: string;
  /** Créditos gastos por funcionalidade. */
  byFeature: Partial<Record<'EDITOR' | 'PUBLICATIONS' | 'MATTERS' | 'COPILOT' | 'KNOWLEDGE', number>>;
  byUser: { userId: string; name: string; credits: number; actions: number }[];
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
  suggestions: (PublicationSuggestion & { source?: 'AI' })[];
}

export interface MatterCaptainResult {
  summary: string;
  current: string;
  timeline: { date: string | null; event: string }[];
  nextSteps: string[];
  attention: string[];
}

/** Insights do cliente (card na ficha do contato): tópicos guardados por pessoa, com pendências e cobranças lidas agora. */
export interface ContactInsightSource {
  type: 'MATTER' | 'CONSULTATION' | 'ACTIVITY';
  id: string;
  label: string;
  link: string;
}
export interface ContactInsights {
  insight: {
    topics: { title: string; detail: string; action: string; sources: ContactInsightSource[] }[];
    notes: string[];
    model: string | null;
    at: string | null;
  } | null;
  /** O insight guardado usou um registro que a pessoa não vê mais: saiu, e a tela pede para gerar de novo. */
  stale?: boolean;
  pending: { id: string; type: string; title: string; date: string | null; overdue: boolean; link: string }[];
  /** Null para quem não acessa o financeiro. */
  overdueCharges:
    { id: string; number: number; dueDate: string | null; value: string; link: string }[] | null;
}

export interface CaptainTaskResponse<T> {
  result: T;
  notes: string[];
  model: string;
  /** Publicação: feita sozinha quando chegou (triagem automática) ou pelo botão, e quando. */
  automatic?: boolean;
  at?: string;
}

/** Resumo da triagem guardada de uma publicação, para a lista (`GET /captain/publications/triage?ids=`). */
export interface PublicationTriageItem {
  urgency: 'ALTA' | 'MEDIA' | 'BAIXA';
  actLabel: string;
  actDescription: string;
  summary: string;
  deadline: { title: string; dueDate: string } | null;
  automatic: boolean;
}

export const STATUS_KEY = ['captain', 'status'] as const;

/** Situação do Assistente para quem está no app (botões e o chat do Assistente). */
export function useCaptainStatus(enabled = true, refetchInterval: number | false = false) {
  return useQuery({
    queryKey: STATUS_KEY,
    queryFn: ({ signal }) => api.get<CaptainStatus>('/captain/status', undefined, { signal }),
    staleTime: 60_000,
    refetchInterval,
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

/**
 * Triagem guardada das publicações de uma página da lista (automática ou do botão), sem gastar resposta. Volta vazia
 * quando o Assistente não está ligado para publicações.
 */
export function usePublicationTriage(ids: string[]) {
  const f = useCaptainFeature('publications');
  const key = ids.join(',');
  const q = useQuery({
    queryKey: ['captain', 'publication-triage', key],
    queryFn: ({ signal }) =>
      api.get<{ items: Record<string, PublicationTriageItem> }>(
        `/captain/publications/triage?ids=${encodeURIComponent(key)}`,
        undefined,
        { signal },
      ),
    enabled: f.visible && ids.length > 0,
    staleTime: 60_000,
    // A triagem automática chega alguns minutos depois da publicação: a lista aberta se atualiza sozinha.
    refetchInterval: 2 * 60_000,
    retry: false,
  });
  return q.data?.items ?? {};
}
