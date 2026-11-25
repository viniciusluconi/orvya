import { useContext } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PublicationSuggestion } from '@orvya/shared';
import { api } from '@/lib/api';
import { AuthCtx } from '@/lib/authContext';

/**
 * Análise com IA (docs/modulos/analise-ia.md): o pedido grava a análise e a fila a processa; a tela consulta a mais
 * recente do item e, enquanto ela estiver na fila ou em andamento, consulta de novo a cada 2 s.
 */
export type AiKind = 'PUBLICATION' | 'MATTER_SUMMARY' | 'MOVEMENT_CLIENT' | 'DOCUMENT';
export type AiStatus = 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED';
export type AiLevel = 'ALTA' | 'MEDIA' | 'BAIXA';

export interface PublicationAiResult {
  summary: string;
  act: string;
  actLabel: string;
  actDescription: string;
  action: string;
  deadline: { days: number; business: boolean; purpose: string; basis: string } | null;
  hearing: { date: string; time: string | null; kind: string; place: string } | null;
  urgency: AiLevel;
  attention: string[];
  confidence: AiLevel;
  /** No formato das sugestões por regra, com o vencimento calculado pelo servidor. */
  suggestions: (PublicationSuggestion & { source?: 'AI' })[];
  notes: string[];
}

export interface MatterAiResult {
  summary: string;
  current: string;
  timeline: { date: string | null; event: string }[];
  nextSteps: string[];
  attention: string[];
  notes: string[];
}

export interface MovementAiResult {
  texto: string;
  internalNote: string;
  notes: string[];
}

export interface DocumentCitation {
  quote: string;
  page: number | null;
  endPage: number | null;
}

export interface DocumentAiResult {
  sections: { title: string; parts: { text: string; citations: DocumentCitation[] }[] }[];
  citedParts: number;
  notes: string[];
}

export interface AiAnalysis<R = unknown> {
  id: string;
  kind: AiKind;
  status: AiStatus;
  result: R | null;
  errorMessage: string | null;
  model: string;
  modelLabel: string;
  /** O item mudou depois da análise. */
  stale: boolean;
  feedback: 'UP' | 'DOWN' | null;
  requestedByName: string | null;
  createdAt: string;
  finishedAt: string | null;
  /** Só na explicação de andamento. */
  clientText?: string | null;
  publishedAt?: string | null;
  publishedByName?: string | null;
  canPublish?: boolean;
}

/**
 * Telas da análise: só com a chave `true` (uma API anterior ao módulo não a envia). Lê o contexto direto, sem exigir o
 * AuthProvider: fora dele (telas de teste, portal), a análise simplesmente não aparece.
 */
export function useAiAnalysisEnabled(): boolean {
  return useContext(AuthCtx)?.features?.aiAnalysis === true;
}

/** O Orvya oferece a análise ao escritório: o administrador pode ligá-la em Configurações › Escritório. */
export function useAiAnalysisOffered(): boolean {
  return useContext(AuthCtx)?.features?.aiAnalysisSetup === true;
}

export const aiAnalysisKey = (kind: AiKind, id: string) => ['ai-analysis', kind, id] as const;

export const isPending = (a: AiAnalysis | null | undefined) => !!a && (a.status === 'QUEUED' || a.status === 'RUNNING');

export function useAiAnalysis<R>(kind: AiKind, id: string, enabled = true) {
  return useQuery({
    queryKey: aiAnalysisKey(kind, id),
    queryFn: ({ signal }) => api.get<{ analysis: AiAnalysis<R> | null }>('/ai-analyses/latest', { kind, id }, { signal }).then((r) => r.analysis),
    enabled: enabled && !!id,
    retry: false,
    refetchInterval: (q) => (isPending(q.state.data) ? 2000 : false),
  });
}

/** Pede a análise (ou recebe a que já serve); `true` pede outra mesmo sem mudança no item. */
export function useRequestAiAnalysis<R>(kind: AiKind, id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (refresh: boolean = false) => api.post<AiAnalysis<R>>('/ai-analyses', { kind, id, refresh }),
    onSuccess: (a) => qc.setQueryData(aiAnalysisKey(kind, id), a),
  });
}

export function useAiFeedback(kind: AiKind, id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ analysisId, value }: { analysisId: string; value: 'UP' | 'DOWN' | null }) => api.put<AiAnalysis>(`/ai-analyses/${analysisId}/feedback`, { value }),
    onSuccess: (a) => qc.setQueryData(aiAnalysisKey(kind, id), a),
  });
}

/** Explicação do andamento: grava o texto revisado e, com `publish`, publica no Portal do Cliente. */
export function useSaveClientText(movementId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ analysisId, text, publish }: { analysisId: string; text: string; publish: boolean }) => api.put<AiAnalysis<MovementAiResult>>(`/ai-analyses/${analysisId}/client-text`, { text, publish }),
    onSuccess: (a) => qc.setQueryData(aiAnalysisKey('MOVEMENT_CLIENT', movementId), a),
  });
}

export function useUnpublishClientText(movementId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (analysisId: string) => api.del<AiAnalysis<MovementAiResult>>(`/ai-analyses/${analysisId}/publication`),
    onSuccess: (a) => qc.setQueryData(aiAnalysisKey('MOVEMENT_CLIENT', movementId), a),
  });
}

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const TEXT_TYPES = ['text/plain', 'text/markdown', 'text/csv', 'text/html', 'application/rtf'];

/** O documento pode ser lido pela IA (o mesmo critério do servidor): PDF, Word, texto ou documento do Orvya. */
export function aiReadable(d: { kind: 'FILE' | 'LINK' | 'STANDARD'; fileName: string | null; mimeType: string | null }): boolean {
  if (d.kind === 'LINK') return false;
  if (d.kind === 'STANDARD' && !d.fileName) return true;
  const mime = (d.mimeType ?? '').split(';')[0].trim().toLowerCase();
  const ext = (d.fileName ?? '').includes('.') ? (d.fileName ?? '').split('.').pop()!.toLowerCase() : '';
  return mime === 'application/pdf' || ext === 'pdf' || mime === DOCX || ext === 'docx' || TEXT_TYPES.includes(mime) || ['txt', 'md', 'csv', 'html', 'htm'].includes(ext);
}

export const LEVEL_LABEL: Record<AiLevel, string> = { ALTA: 'Alta', MEDIA: 'Média', BAIXA: 'Baixa' };
