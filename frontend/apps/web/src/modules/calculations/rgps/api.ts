import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { BadgeTone } from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';

/** Cálculos previdenciários (RGPS) feitos pela API da Fábrica de Cálculos do TRF3 (docs/modulos/calculos-previdenciarios.md). */
export type RgpsKind = 'BENEFICIOS' | 'ATRASADOS' | 'VALOR_CAUSA';
export type RgpsStatus = 'DRAFT' | 'QUEUED' | 'RUNNING' | 'COMPUTED' | 'FAILED';
export type PdfPart = 'tempo' | 'rmi' | 'atrasados' | 'alcada';

export interface RgpsDetail<I = Record<string, unknown>, R = unknown> {
  id: string;
  kind: RgpsKind;
  kindLabel: string;
  description: string;
  status: RgpsStatus;
  input: I;
  options: { calcularRmi?: boolean; porGrupos?: boolean };
  result: R | null;
  messages: string[];
  error: { code: string | null; message: string } | null;
  permalinks: Partial<Record<'tempo' | 'rmi' | 'atrasados', string>>;
  pdfs: { part: PdfPart; label: string; name: string; pages: number | null; size: number | null }[];
  summary: { label: string; value: string | null } | null;
  matter: { id: string; title: string } | null;
  contact: { id: string; name: string } | null;
  canManage: boolean;
  createdAt: string;
  updatedAt: string;
  queuedAt: string | null;
  computedAt: string | null;
}

export interface RgpsIntegrationStatus {
  /** Ligada e com chave: as calculadoras da Fábrica podem calcular. */
  active: boolean;
  /** Ligada (mesmo sem chave): as tabelas públicas de índices respondem. */
  tables: boolean;
  message: string | null;
}

export const RGPS_STATUS_LABEL: Record<RgpsStatus, string> = {
  DRAFT: 'Rascunho',
  QUEUED: 'Na fila da Fábrica',
  RUNNING: 'Calculando na Fábrica',
  COMPUTED: 'Calculado',
  FAILED: 'Falhou',
};

export const RGPS_STATUS_TONE: Record<RgpsStatus, BadgeTone> = {
  DRAFT: 'neutral',
  QUEUED: 'info',
  RUNNING: 'info',
  COMPUTED: 'success',
  FAILED: 'danger',
};

/** Rota da calculadora de cada tipo salvo. */
export const rgpsPath = (kind: RgpsKind, id?: string) => {
  const base = kind === 'BENEFICIOS' ? '/app/calculos/rgps/beneficios' : '/app/calculos/rgps/atrasados';
  return id ? `${base}/${id}` : base;
};

export const isRunning = (status?: RgpsStatus) => status === 'QUEUED' || status === 'RUNNING';

/** Prazo do servidor para dar a fila por perdida e aceitar o reenvio (RgpsCalculationsService::STALE_QUEUE_MINUTES). */
const STALE_QUEUE_MS = 20 * 60_000;

type Queued = Pick<RgpsDetail, 'status' | 'queuedAt'>;
const staleAt = (d?: Queued) =>
  d && isRunning(d.status) ? (d.queuedAt ? Date.parse(d.queuedAt) : 0) + STALE_QUEUE_MS : Infinity;

/** Na fila há mais tempo do que uma tentativa pode levar: nada mais vai chegar sem um novo envio. */
export const isStalled = (d?: Queued) => Date.now() >= staleAt(d);

/** O mesmo, com a tela aberta se atualizando na hora em que o prazo passa. */
export function useStalled(d?: Queued) {
  const [, refresh] = useState(0);
  const at = staleAt(d);
  useEffect(() => {
    const left = at - Date.now();
    if (left <= 0 || left === Infinity) return;
    const timer = setTimeout(() => refresh((n) => n + 1), left);
    return () => clearTimeout(timer);
  }, [at]);
  return isStalled(d);
}

/** A tela nova só aparece com a chave do /auth/me (uma API anterior ao módulo não envia a chave). */
export function useRgpsEnabled() {
  const me = useMe();
  return me.features.rgpsCalculations === true;
}

export function useRgpsIntegration(enabled = true) {
  return useQuery({
    queryKey: ['rgps', 'status'],
    enabled,
    staleTime: 60_000,
    queryFn: ({ signal }) => api.get<RgpsIntegrationStatus>('/rgps/status', undefined, { signal }),
  });
}

export type ReadingType =
  'cnis' | 'carta' | 'rdctc' | 'pap' | 'prevjud' | 'calc-tempo' | 'calc-rmi' | 'calc-atrasados';

type ReadingState<T> =
  | { state: 'idle' }
  | { state: 'running'; fileName: string }
  | { state: 'done'; fileName: string; result: T; messages: string[] }
  | { state: 'failed'; fileName: string; error: string };

/** Consultas seguidas sem resposta (rede ou servidor) antes de desistir: a leitura continua na fila enquanto isso. */
const READING_MAX_FAILURES = 6;
const isTransient = (e: unknown) => !(e instanceof ApiError) || e.status >= 500 || e.status === 429;

/**
 * Leitura de documento pela Fábrica (CNIS, carta de concessão, RDCTC, PAP, PrevJud ou arquivo .calc): envia o arquivo,
 * acompanha o job e devolve o resultado para a tela usar. Nada é gravado até a pessoa salvar o cálculo.
 */
export function useReading<T = unknown>(onDone?: (result: T, messages: string[]) => void) {
  const [reading, setReading] = useState<ReadingState<T>>({ state: 'idle' });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const done = useRef(onDone);
  done.current = onDone;
  // Muda a cada envio e ao sair da tela: a resposta que chegar depois não é mais desta leitura.
  const current = useRef(0);
  useEffect(
    () => () => {
      current.current++;
      clearTimeout(timer.current);
    },
    [],
  );
  const poll = (run: number, id: string, fileName: string, attempt = 0, failures = 0) => {
    timer.current = setTimeout(
      async () => {
        try {
          const r = await api.get<{
            state: 'running' | 'done' | 'failed';
            result?: T;
            messages?: string[];
            error?: string;
          }>(`/rgps/readings/${id}`);
          if (run !== current.current) return;
          if (r.state === 'running') {
            if (attempt > 150)
              setReading({
                state: 'failed',
                fileName,
                error: 'A leitura demorou mais que o esperado. Envie o arquivo de novo.',
              });
            else poll(run, id, fileName, attempt + 1);
            return;
          }
          if (r.state === 'failed') {
            setReading({ state: 'failed', fileName, error: r.error ?? 'A leitura não foi concluída.' });
            return;
          }
          setReading({ state: 'done', fileName, result: r.result as T, messages: r.messages ?? [] });
          done.current?.(r.result as T, r.messages ?? []);
        } catch (e) {
          if (run !== current.current) return;
          if (isTransient(e) && failures + 1 < READING_MAX_FAILURES)
            poll(run, id, fileName, attempt + 1, failures + 1);
          else setReading({ state: 'failed', fileName, error: errorMessage(e) });
        }
      },
      attempt < 5 ? 1500 : 3000,
    );
  };
  const start = async (type: ReadingType, file: File) => {
    clearTimeout(timer.current);
    const run = ++current.current;
    setReading({ state: 'running', fileName: file.name });
    try {
      const form = new FormData();
      form.append('file', file);
      const r = await api.upload<{ id: string }>(`/rgps/readings/${type}`, form);
      if (run === current.current) poll(run, r.id, file.name);
    } catch (e) {
      if (run === current.current)
        setReading({ state: 'failed', fileName: file.name, error: errorMessage(e) });
    }
  };
  return { reading, start, reset: () => setReading({ state: 'idle' }) };
}

// ------------------------------------------------------------------ formatos

export const brl = (value: string | number | null | undefined) =>
  value === null || value === undefined || value === ''
    ? '—'
    : Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const dateBR = (iso?: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');

export const ymBR = (ym?: string | null) => (ym ? ym.slice(0, 7).split('-').reverse().join('/') : '—');

/** Número em pt-BR com casas fixas (fatores, percentuais). */
export const num = (value: number | null | undefined, digits = 2) =>
  value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : value.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** Data local de hoje (America/Sao_Paulo) em ISO. */
export const todayIso = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
