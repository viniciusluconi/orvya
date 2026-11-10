import { Card as StatCardRoot } from '@orvya/ui/shadcn/card';
import { Tooltip } from '@orvya/ui';
import { useSearchParams } from 'react-router-dom';
import { ErrorCard } from '@/components/ErrorCard';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon, Badge, Banner, Button, Checkbox, Field, Modal, ProgressBar, Select, Spinner, TextInput, useToast, type BadgeTone, type ToastId } from '@orvya/ui';
import { OPS_OPERATION_KIND_LABEL, OPS_OPERATION_STATUS_LABEL } from '@orvya/shared';
import { ApiError, api } from '@/lib/api';
import { OPS, type OperationDetail, type ServerRow, type Violation } from './api';
import { dateTime, hhmm, ms } from './fmt';
import { cn } from '@orvya/ui/lib/utils';

/** Barra de filtros/ações das telas de operações (campos alinhados pela base, quebrando linha). */
export const toolbarClass = 'page-toolbar mb-4 items-end [&>[data-slot=field]]:w-auto';
/** Texto monoespaçado (logs, saídas e JSON). */
export const monoClass = 'font-mono text-sm leading-normal';
/** Tons de status em texto. */
export const toneClass = { ok: 'text-[var(--color-emerald-700)] dark:text-[var(--color-emerald-300)]', warn: 'text-[var(--color-amber-700)] dark:text-[var(--color-amber-300)]', bad: 'text-destructive' } as const;
/** Superfície escura de terminal para saídas e logs. */
const consoleClass = 'overflow-auto whitespace-pre-wrap [word-break:break-word] rounded-md bg-foreground p-3 text-muted';
/** Cartão de indicador (também usado como esqueleto de carregamento). */
const statCardClass = 'min-w-0 gap-3 p-4';

export { ErrorCard } from '@/components/ErrorCard';

/** Banner vermelho de agente offline (doc 06 §B.8.1). */
export function AgentDownBanner({ since }: { since?: string | null }) {
  return (
    <Banner tone="danger" title="Monitoramento indisponível">
      {since ? `O monitoramento deste servidor não responde desde ${hhmm(since)} (${dateTime(since)}).` : 'O monitoramento deste servidor não responde.'} Se persistir, peça a um técnico para verificar o serviço orvya-ops-agent no servidor.
    </Banner>
  );
}

const OP_TONE: Record<string, BadgeTone> = { QUEUED: 'neutral', RUNNING: 'info', SUCCEEDED: 'success', FAILED: 'danger', REJECTED: 'warning' };
export const OpStatusBadge = ({ status }: { status: string }) => <Badge tone={OP_TONE[status] ?? 'neutral'}>{OPS_OPERATION_STATUS_LABEL[status] ?? status}</Badge>;

const STATE_TONE: Record<string, BadgeTone> = {
  running: 'success',
  active: 'success',
  exited: 'danger',
  created: 'neutral',
  inactive: 'danger',
  restarting: 'caution',
  activating: 'warning',
  deactivating: 'warning',
  paused: 'warning',
  dead: 'danger',
  failed: 'danger',
  removing: 'warning',
};
const STATE_LABEL: Record<string, string> = { running: 'Rodando', exited: 'Parado', created: 'Criado', restarting: 'Reiniciando', paused: 'Pausado', dead: 'Morto', removing: 'Removendo', active: 'Ativo', inactive: 'Inativo', failed: 'Falhou', activating: 'Iniciando', deactivating: 'Parando' };
export const StateBadge = ({ state }: { state: string }) => <Badge tone={STATE_TONE[state] ?? 'neutral'}>{STATE_LABEL[state] ?? state}</Badge>;

const SEV_TONE: Record<string, BadgeTone> = { INFO: 'info', WARNING: 'warning', CRITICAL: 'danger' };
export const SeverityBadge = ({ severity, label }: { severity: string; label: string }) => <Badge tone={SEV_TONE[severity] ?? 'neutral'}>{label}</Badge>;

export const LockIcon = () => (
  <Tooltip content="Recurso protegido da plataforma"><span aria-label="Protegido" className="inline-flex items-center gap-1">
    <Icon name="lock" size={13} />
  </span></Tooltip>
);

/** Barra de % com cor por faixa. */
export function PctBar({ value, warn = 80, bad = 90 }: { value: number; warn?: number; bad?: number }) {
  const v = Math.max(0, Math.min(100, value || 0));
  return (
    <div className="row flex-nowrap gap-[var(--space-2)]">
      <ProgressBar value={v} label="Uso de recursos" tone={v >= bad ? 'danger' : v >= warn ? 'warning' : 'success'} />
      <span className="tabular min-w-12 text-right">
        {v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%
      </span>
    </div>
  );
}

export function StatCard({ label, icon, value, sub, tone, dim, progress }: { label: string; icon?: ReactNode; value: ReactNode; sub?: ReactNode; tone?: 'ok' | 'warn' | 'bad'; dim?: boolean; progress?: number | null }) {
  const effectiveTone = dim ? undefined : tone;
  return (
    <StatCardRoot role="group" aria-label={label} data-tone={effectiveTone ?? 'neutral'} className={cn(statCardClass, {
      'border-l-4 border-l-emerald-600': effectiveTone === 'ok',
      'border-l-4 border-l-orange-500': effectiveTone === 'warn',
      'border-l-4 border-l-red-600': effectiveTone === 'bad',
      'bg-muted/40': dim,
    })}>
      <span className="flex min-w-0 items-center gap-2 text-sm font-normal text-muted-foreground">
        {icon && <span aria-hidden className={cn('flex size-7 shrink-0 items-center justify-center rounded-md bg-muted', effectiveTone && toneClass[effectiveTone])}>{icon}</span>}
        {label}
      </span>
      <span className={cn('flex min-w-0 flex-wrap items-center gap-1 text-2xl leading-tight font-semibold tabular-nums [overflow-wrap:anywhere]', effectiveTone ? toneClass[effectiveTone] : 'text-foreground')}>{value}</span>
      {progress != null && !dim && <ProgressBar value={progress} label={`${label} — utilização`} tone={effectiveTone === 'bad' ? 'danger' : effectiveTone === 'warn' ? 'warning' : 'success'} className="h-1.5 flex-none" />}
      {sub && <span className="text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">{sub}</span>}
      {dim && <span className="text-xs text-muted-foreground">Última leitura disponível</span>}
    </StatCardRoot>
  );
}

/** Seletor de servidor (aparece quando há mais de um). */
export function ServerSelect({ servers, value, onChange }: { servers: ServerRow[]; value: string; onChange: (id: string) => void }) {
  if (!servers.length) return <span className="muted">Nenhum servidor disponível</span>;
  return (
    <div className="w-full min-w-0 sm:w-60"><Select aria-label="Servidor" value={value} onChange={(e) => onChange(e.target.value)} options={servers.map((x) => ({ value: x.id, label: `${x.name}${x.status === 'UNREACHABLE' ? ' (offline)' : ''}` }))} /></div>
  );
}

export function ViolationList({ violations, title = 'A especificação contém configurações não permitidas:' }: { violations: Violation[]; title?: string }) {
  if (!violations.length) return null;
  return (
    <Banner tone="danger" title={title}>
      <ul className="m-0 pl-5 text-sm text-destructive [&_code]:rounded-xs [&_code]:bg-muted [&_code]:px-1 [&_code]:text-sm">
        {violations.map((v, i) => (
          <li key={i}>
            {v.path && <code>{v.path}</code>} {v.message}
          </li>
        ))}
      </ul>
    </Banner>
  );
}

/** Extrai `violations` de um erro 422 SPEC_INVALID (ou 409 PORT_IN_USE). */
export function violationsOf(e: unknown): Violation[] | null {
  if (e instanceof ApiError && Array.isArray((e.details as any)?.violations)) return (e.details as any).violations as Violation[];
  return null;
}

// ------------------------------------------------------------------ confirmação reforçada
export interface ProtectedConfirm {
  title: string;
  name: string;
  message?: ReactNode;
  confirmLabel?: string;
  onConfirm: (body: { confirmName: string; acknowledgeProtected: true }) => Promise<unknown> | void;
}

/** Recurso protegido: digitar o nome + aceite (doc 06 §C.3). */
export function ProtectedConfirmModal({ req, onClose }: { req: ProtectedConfirm | null; onClose: () => void }) {
  const [typed, setTyped] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  useEffect(() => {
    setTyped('');
    setAck(false);
    setBusy(false);
  }, [req]);
  if (!req) return null;
  const ok = typed === req.name && ack;
  return (
    <Modal
      open
      onClose={() => { if (!inFlight.current) onClose(); }}
      title={req.title}
      width={520}
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant="destructive"
            disabled={!ok}
            loading={busy}
            onClick={async () => {
              if (inFlight.current) return;
              inFlight.current = true;
              setBusy(true);
              // O erro já é avisado no toast da operação; o modal fica aberto para nova tentativa.
              try {
                await req.onConfirm({ confirmName: req.name, acknowledgeProtected: true });
                onClose();
              } catch {
                // mantém o modal aberto
              } finally {
                inFlight.current = false;
                setBusy(false);
              }
            }}
          >
            {req.confirmLabel ?? 'Confirmar'}
          </Button>
        </>
      }
    >
      <div className="stack-sm">
        <p>{req.message ?? 'Este é um recurso protegido da plataforma.'}</p>
        <Field label={`Digite "${req.name}" para confirmar`} required htmlFor="ops-confirm-name">
          <TextInput id="ops-confirm-name" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </Field>
        <Checkbox checked={ack} onCheckedChange={(checked) => setAck((checked === true))} label="Entendo que isso pode interromper a plataforma" />
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ acompanhamento de operações
/** Aviso "processando" aberto no envio de cada operação; o acompanhamento conclui o mesmo aviso. */
const operationToasts = new Map<string, ToastId>();
const operationToastId = (id: string) => operationToasts.get(id) ?? `ops-operation-${id}`;
const isRunning = (status?: string) => !!status && ['QUEUED', 'RUNNING'].includes(status);

/** Painel de saída de uma OpsOperation (polling de 2 s enquanto QUEUED/RUNNING). */
export function OperationModal({ id, onClose, onDone }: { id: string | null; onClose: () => void; onDone?: (op: OperationDetail) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const notified = useRef<string | null>(null);
  /** Operação com aviso "processando" aberto neste acompanhamento. */
  const live = useRef<string | null>(null);
  const announced = useRef<string | null>(null);
  const q = useQuery({
    queryKey: ['ops', 'operation', id],
    enabled: !!id,
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<OperationDetail>(`${OPS}/operations/${id}`, undefined, { signal }),
    refetchInterval: (query) => (query.state.data && isRunning(query.state.data.status) ? 2000 : false),
  });
  const status = q.data?.status;
  useEffect(() => {
    if (!id || q.data?.id !== id || notified.current === id) return;
    const op = q.data;
    const toastId = operationToastId(id);
    if (isRunning(op.status)) {
      if (live.current !== id) {
        live.current = id;
        toast.loading(`${OPS_OPERATION_KIND_LABEL[op.kind] ?? 'Operação'} em execução…`, { id: toastId });
      }
      return;
    }
    notified.current = id;
    // Operação reaberta do histórico já concluída: o status fica no painel, sem aviso.
    if (live.current === id || operationToasts.has(id)) {
      announced.current = id;
      if (op.status === 'SUCCEEDED') toast.success('Operação concluída.', { id: toastId });
      else if (op.status === 'REJECTED') toast.warning(op.error ?? 'A operação foi recusada. Revise os avisos.', { id: toastId });
      else toast.error(op.error ?? 'Não foi possível concluir a operação.', { id: toastId });
    }
    live.current = null;
    operationToasts.delete(id);
    qc.invalidateQueries({ queryKey: ['ops'] });
    onDone?.(op);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, id]);
  // Fechar o acompanhamento (ou sair da página) não interrompe a operação: o aviso deixa de girar.
  useEffect(
    () => () => {
      if (!id || notified.current === id || (live.current !== id && !operationToasts.has(id))) return;
      toast.info('A operação continua em execução. Acompanhe pelo histórico de operações.', { id: operationToastId(id) });
      live.current = null;
      operationToasts.delete(id);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id],
  );
  if (!id) return null;
  const op = q.data;
  const tracked = !!op && (announced.current === op.id || live.current === op.id || operationToasts.has(op.id));
  return (
    <Modal open onClose={onClose} title={op ? (OPS_OPERATION_KIND_LABEL[op.kind] ?? op.kind) : 'Operação'} width={760} footer={<Button variant="outline" onClick={onClose}>Fechar</Button>}>
      {q.isError ? (
        <ErrorCard error={q.error} onRetry={q.refetch} />
      ) : !op ? (
        <Spinner />
      ) : (
        <div className="stack-sm">
          <p className="muted">Operação {op.id}. Fechar este acompanhamento mantém a execução; consulte o histórico de operações para reabri-la.</p>
          <div className="row">
            <OpStatusBadge status={op.status} />
            <span className="muted small">
              Alvo: <strong>{op.target}</strong> · Por {op.actor?.name ?? '—'} · {dateTime(op.createdAt)} {op.durationMs !== null && `· ${ms(op.durationMs)}`}
            </span>
            {isRunning(op.status) && <Spinner label="Em execução..." />}
          </div>
          {/* O desfecho da operação acompanhada vem no toast; o motivo fica no painel ao reabrir pelo histórico. */}
          {op.error && !tracked && <Banner tone="danger">{op.error}</Banner>}
          <pre className={cn(consoleClass, monoClass, 'max-h-[420px] min-h-[120px]')} aria-label="Saída da operação">
            {op.output || (isRunning(op.status) ? 'Aguardando saída...' : 'Sem saída.')}
          </pre>
        </div>
      )}
    </Modal>
  );
}

/**
 * Hook: `track(operationId, toastId?)` abre o painel de progresso. Com `toastId` (o "processando" do envio),
 * o mesmo aviso acompanha a execução até o desfecho.
 */
export function useOperationTracker(onDone?: (op: OperationDetail) => void) {
  const [params, setParams] = useSearchParams();
  const id = params.get('operation');
  const track = (next: string | null, toastId?: ToastId) => {
    if (next && toastId !== undefined) operationToasts.set(next, toastId);
    setParams((previous) => { const updated = new URLSearchParams(previous); if (next) updated.set('operation', next); else updated.delete('operation'); return updated; }, { replace: true });
  };
  return { track, node: <OperationModal id={id} onClose={() => track(null)} onDone={onDone} /> };
}

/** Linhas de log (monoespaçado 12px com timestamp). */
export function LogLines({ lines, empty = 'Nenhuma linha encontrada.' }: { lines: { ts: string | null; message: string; priority?: number; stream?: string }[]; empty?: string }) {
  const box = cn(consoleClass, monoClass, 'max-h-[520px]');
  if (!lines.length) return <div className={box}>{empty}</div>;
  return (
    <div className={box} role="log">
      {lines.map((l, i) => (
        <div key={i} className={l.stream === 'stderr' || (l.priority !== undefined && l.priority <= 3) ? 'text-[var(--chart-2)]' : l.priority === 4 ? 'text-[var(--chart-2)]' : undefined}>
          {l.ts && <span className="mr-2 text-muted-foreground">{dateTime(l.ts).replace(',', '')}</span>}
          {l.message}
        </div>
      ))}
    </div>
  );
}
