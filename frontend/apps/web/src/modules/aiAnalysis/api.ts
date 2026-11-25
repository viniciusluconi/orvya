import { useContext } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PublicationSuggestion } from '@orvya/shared';
import { api } from '@/lib/api';
import { AuthCtx } from '@/lib/authContext';

/**
 * Análise com IA (docs/modulos/analise-ia.md): o pedido grava a análise e a fila a processa; a tela consulta a mais
 * recente do item e, enquanto ela estiver na fila ou em andamento, consulta de novo a cada 2 s.
 */
export type AiKind = 'PUBLICATION' | 'MATTER_SUMMARY' | 'MOVEMENT_CLIENT' | 'DOCUMENT' | 'DRAFT' | 'DOCUMENT_REVIEW' | 'CASE_LAW';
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

/** Trecho citado: a página (PDF), só o trecho (texto) ou a página oficial encontrada (jurisprudência). */
export interface DocumentCitation {
  quote: string;
  page: number | null;
  endPage: number | null;
  url?: string;
  title?: string;
}

export interface AiSection {
  title: string;
  parts: { text: string; citations: DocumentCitation[] }[];
}

/** Citação de jurisprudência encontrada no texto, a conferir no site do tribunal. */
export interface CaseLawFlag {
  text: string;
  kind: 'SUMULA_VINCULANTE' | 'SUMULA' | 'TEMA' | 'DECISAO' | 'PROCESSO';
  court: string | null;
  searchUrl: string | null;
}

export interface DocumentAiResult {
  sections: AiSection[];
  citedParts: number;
  /** Só na revisão de peça. */
  flags?: CaseLawFlag[];
  notes: string[];
}

export interface DraftAiResult {
  title: string;
  html: string;
  pending: string[];
  flags: CaseLawFlag[];
  remarks: string;
  typeLabel: string;
  savedDocumentId: string | null;
  notes: string[];
}

export interface CaseLawAiResult {
  sections: AiSection[];
  citedParts: number;
  sources: { url: string; title: string }[];
  searches: number;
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
  /** Pedido da minuta ou pergunta da pesquisa. */
  options?: Record<string, unknown> | null;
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

/** A análise mais recente do item e, quando a IA não pode rodar nele (fase 4), o motivo. */
export interface AiLatest<R> {
  analysis: AiAnalysis<R> | null;
  blockedReason?: string | null;
}

/** Telas da análise: só com a chave `true` (uma API anterior ao módulo não a envia). Lê o contexto direto, sem exigir o
 * AuthProvider: fora dele (telas de teste, portal), a análise simplesmente não aparece. */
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
    queryFn: ({ signal }) => api.get<AiLatest<R>>('/ai-analyses/latest', { kind, id }, { signal }),
    enabled: enabled && !!id,
    retry: false,
    refetchInterval: (q) => (isPending(q.state.data?.analysis) ? 2000 : false),
  });
}

export type AiRequest = boolean | { refresh?: boolean; options?: Record<string, unknown> };

/** Pede a análise (ou recebe a que já serve); `true` pede outra mesmo sem mudança no item. */
export function useRequestAiAnalysis<R>(kind: AiKind, id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (arg: AiRequest = false) => {
      const { refresh = false, options } = typeof arg === 'boolean' ? { refresh: arg, options: undefined } : arg;
      return api.post<AiAnalysis<R>>('/ai-analyses', { kind, id, refresh, ...(options ? { options } : {}) });
    },
    onSuccess: (a) => qc.setQueryData<AiLatest<R>>(aiAnalysisKey(kind, id), (old) => ({ analysis: a, blockedReason: old?.blockedReason ?? null })),
  });
}

function useSetAnalysis(kind: AiKind, id: string) {
  const qc = useQueryClient();
  return <R>(a: AiAnalysis<R>) => qc.setQueryData<AiLatest<R>>(aiAnalysisKey(kind, id), (old) => ({ analysis: a, blockedReason: old?.blockedReason ?? null }));
}

export function useAiFeedback(kind: AiKind, id: string) {
  const set = useSetAnalysis(kind, id);
  return useMutation({
    mutationFn: ({ analysisId, value }: { analysisId: string; value: 'UP' | 'DOWN' | null }) => api.put<AiAnalysis>(`/ai-analyses/${analysisId}/feedback`, { value }),
    onSuccess: (a) => set(a),
  });
}

/** Explicação do andamento: grava o texto revisado e, com `publish`, publica no Portal do Cliente. */
export function useSaveClientText(movementId: string) {
  const set = useSetAnalysis('MOVEMENT_CLIENT', movementId);
  return useMutation({
    mutationFn: ({ analysisId, text, publish }: { analysisId: string; text: string; publish: boolean }) => api.put<AiAnalysis<MovementAiResult>>(`/ai-analyses/${analysisId}/client-text`, { text, publish }),
    onSuccess: (a) => set(a),
  });
}

export function useUnpublishClientText(movementId: string) {
  const set = useSetAnalysis('MOVEMENT_CLIENT', movementId);
  return useMutation({
    mutationFn: (analysisId: string) => api.del<AiAnalysis<MovementAiResult>>(`/ai-analyses/${analysisId}/publication`),
    onSuccess: (a) => set(a),
  });
}

/** Salva a minuta pronta como documento do processo (o mesmo documento, se já foi salva). */
export function useSaveDraftDocument(matterId: string) {
  const qc = useQueryClient();
  const set = useSetAnalysis('DRAFT', matterId);
  return useMutation({
    mutationFn: (analysisId: string) => api.post<{ analysis: AiAnalysis<DraftAiResult>; document: { id: string; description: string } }>(`/ai-analyses/${analysisId}/document`),
    onSuccess: (r) => {
      set(r.analysis);
      void qc.invalidateQueries({ queryKey: ['documents'] });
      void qc.invalidateQueries({ queryKey: ['matters', matterId] });
    },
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

/** Tipos de documento da minuta (os mesmos do servidor, `AiPrompts::DRAFT_TYPES`). */
export const DRAFT_TYPES: { value: string; label: string }[] = [
  { value: 'PETICAO_INICIAL', label: 'Petição inicial' },
  { value: 'CONTESTACAO', label: 'Contestação' },
  { value: 'REPLICA', label: 'Réplica' },
  { value: 'MANIFESTACAO', label: 'Manifestação' },
  { value: 'RECURSO', label: 'Recurso' },
  { value: 'CONTRARRAZOES', label: 'Contrarrazões' },
  { value: 'EMBARGOS_DECLARACAO', label: 'Embargos de declaração' },
  { value: 'ACORDO', label: 'Minuta de acordo' },
  { value: 'NOTIFICACAO', label: 'Notificação extrajudicial' },
  { value: 'CONTRATO_HONORARIOS', label: 'Contrato de honorários' },
  { value: 'PROCURACAO', label: 'Procuração' },
  { value: 'OUTRO', label: 'Outro documento' },
];
