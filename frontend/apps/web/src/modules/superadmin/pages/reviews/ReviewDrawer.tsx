import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, EmptyState, Modal, Skeleton, Spinner, useConfirm, useToast } from '@orvya/ui';
import { CircleCheck, CircleX, FileText } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import { reviewsPath } from '../../paths';
import { isReviewActive, REVIEW_KIND_TEXT, REVIEW_MODE_LABEL, REVIEW_STATUS_LABEL, REVIEW_STATUS_TONE, type ReviewDetail } from './reviewTypes';

const SEVERITY: Record<string, ['danger' | 'warning' | 'neutral', string]> = { alta: ['danger', 'Alta'], media: ['warning', 'Média'], baixa: ['neutral', 'Baixa'] };
const number = (value: number) => value.toLocaleString('pt-BR');

/** Linhas do registro: `[HH:MM:SS] texto`, com marcas para a fala da IA, chamadas de ferramenta e resultados. */
function parseLog(log: string) {
  const entries: { time: string | null; text: string; kind: 'ai' | 'tool' | 'ok' | 'fail' | 'warn' | 'info' }[] = [];
  for (const raw of log.split('\n')) {
    if (!raw.trim()) continue;
    const match = /^\[(\d{2}:\d{2}:\d{2})\] ?(.*)$/.exec(raw);
    if (!match && entries.length) { entries[entries.length - 1].text += `\n${raw}`; continue; }
    const text = match ? match[2] : raw;
    const kind = text.startsWith('IA:') ? 'ai'
      : text.startsWith('→') ? 'tool'
        : /^\s*✓/.test(text) ? 'ok'
          : /^\s*✗/.test(text) ? 'fail'
            : /recusada|nova tentativa|nova sessão|^Retomada|voltou para a fila|infraestrutura|^API:|^API da OpenAI:|^Claude Code: |^Codex CLI: |^A IA parou|interrompida|tempo máximo/i.test(text) ? 'warn' : 'info';
    entries.push({ time: match ? match[1] : null, text, kind });
  }
  return entries;
}

const GLYPH: Record<string, string> = { ai: '●', tool: '●', ok: '⎿ ✓', fail: '⎿ ✗', warn: '●', info: '●' };
const GLYPH_CLASS: Record<string, string> = {
  ai: 'text-primary-foreground', tool: 'text-success', ok: 'text-success', fail: 'text-destructive', warn: 'text-warning', info: 'text-sa-sidebar-active',
};

function ReviewLog({ log, running }: { log: string; running: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const entries = parseLog(log);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [log]);
  return (
    <div ref={box} role="log" aria-label="Registro da revisão" tabIndex={0} className="max-h-96 overflow-auto rounded-md bg-sa-sidebar px-4 py-3 font-mono text-xs leading-5 text-primary-foreground">
      {entries.length === 0 && <p className="m-0 text-sa-sidebar-muted">Sem registros ainda.</p>}
      {entries.map((entry, index) => (
        <div key={index} className="flex gap-2">
          <span aria-hidden className={cn('w-6 shrink-0', GLYPH_CLASS[entry.kind])}>{GLYPH[entry.kind]}</span>
          <span className={cn('min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]', entry.kind === 'info' && 'text-sa-sidebar-foreground', entry.kind === 'fail' && 'text-destructive')}>{entry.text}</span>
          {entry.time && <span className="shrink-0 text-sa-sidebar-muted">{entry.time}</span>}
        </div>
      ))}
      {running && <div className="mt-1 animate-pulse text-sa-sidebar-active">✻ Revisando…</div>}
    </div>
  );
}

function DiffView({ reviewId, path }: { reviewId: string; path: string }) {
  const q = useQuery({ queryKey: ['sa', 'reviews', reviewId, 'diff', path], queryFn: ({ signal }) => api.get<{ diff: string }>(`/superadmin/reviews/${reviewId}/diff`, { path }, { signal }) });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (!q.data) return <Skeleton count={4} />;
  if (!q.data.diff.trim()) return <p className="m-0 text-xs text-muted-foreground">O arquivo voltou ao conteúdo original.</p>;
  return (
    <pre className="m-0 max-h-80 overflow-auto rounded-md border border-border bg-muted p-3 text-xs leading-5" aria-label={`Diferenças em ${path}`}>
      {q.data.diff.split('\n').map((line, index) => (
        <span key={index} className={cn('block whitespace-pre', line.startsWith('+') && !line.startsWith('+++') && 'text-success', line.startsWith('-') && !line.startsWith('---') && 'text-destructive', line.startsWith('@@') && 'text-primary-text')}>{line || ' '}</span>
      ))}
    </pre>
  );
}

/**
 * Relatório de uma revisão por IA: situação, uso, resultado, achados, verificações, arquivos alterados (com o diff
 * contra os originais guardados) e o registro. Atualiza a cada 4 s enquanto a revisão está na fila ou em andamento.
 */
export function ReviewDrawer({ reviewId, onClose }: { reviewId: string | null; onClose: () => void }) {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [openFile, setOpenFile] = useState<string | null>(null);
  useEffect(() => setOpenFile(null), [reviewId]);
  const q = useQuery({
    queryKey: ['sa', 'reviews', 'detail', reviewId],
    queryFn: ({ signal }) => api.get<ReviewDetail>(`/superadmin/reviews/${reviewId}`, undefined, { signal }),
    enabled: !!reviewId,
    refetchInterval: (query) => (isReviewActive(query.state.data?.status) ? 4000 : false),
  });
  const wasActive = useRef(false);
  useEffect(() => {
    const active = isReviewActive(q.data?.status);
    if (wasActive.current && !active) void qc.invalidateQueries({ queryKey: ['sa', 'reviews'] });
    wasActive.current = active;
  }, [q.data?.status, qc]);
  const cancel = useMutation({
    mutationFn: () => api.post(`/superadmin/reviews/${reviewId}/cancel`),
    onMutate: () => toast.loading('Pedindo o cancelamento…'),
    onSuccess: (_r, _v, id) => { toast.success('Cancelamento pedido. A revisão para no próximo passo.', { id }); void q.refetch(); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const r = q.data;
  const active = isReviewActive(r?.status);
  const usage = r?.usage;
  return (
    <Modal
      open={!!reviewId}
      onClose={onClose}
      placement="drawer"
      size="medium"
      title={r ? `Revisão · ${r.targetName}` : 'Revisão'}
      footer={active && perms.canWrite && r && !r.cancelRequested ? (
        <Button variant="outline" loading={cancel.isPending} onClick={async () => { if (await confirm({ title: 'Cancelar esta revisão?', message: 'A IA para no próximo passo. As alterações feitas até aqui continuam no código local, com os originais guardados para comparação.', confirmLabel: 'Cancelar revisão', danger: true })) cancel.mutate(); }}>Cancelar revisão</Button>
      ) : undefined}
    >
      {q.isError ? <ErrorCard error={q.error} onRetry={q.refetch} title="Não foi possível carregar a revisão." /> : !r ? <Spinner label="Carregando…" /> : (
        <div className="space-y-6 text-sm">
          <div className="flex flex-wrap items-center gap-2" role="status">
            <Badge tone={REVIEW_STATUS_TONE[r.status]}>{REVIEW_STATUS_LABEL[r.status]}</Badge>
            {active && <span className="text-muted-foreground">{r.cancelRequested ? 'Cancelando…' : r.status === 'QUEUED' ? 'Aguardando o executor de revisões' : `A IA está revisando ${(REVIEW_KIND_TEXT[r.kind] ?? REVIEW_KIND_TEXT.module).noun}`}</span>}
            {!active && r.availableAt && <span className="text-muted-foreground">Nova revisão a partir de {dateTime(r.availableAt)}</span>}
          </div>
          <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5">
            <dt className="text-muted-foreground">Pedida</dt><dd className="m-0">{dateTime(r.queuedAt)}{r.requestedBy ? ` por ${r.requestedBy.name}` : ''}</dd>
            {r.startedAt && <><dt className="text-muted-foreground">Iniciada</dt><dd className="m-0">{dateTime(r.startedAt)}</dd></>}
            {r.finishedAt && <><dt className="text-muted-foreground">Concluída</dt><dd className="m-0">{dateTime(r.finishedAt)}</dd></>}
            <dt className="text-muted-foreground">Modelo</dt><dd className="m-0 font-mono text-xs [overflow-wrap:anywhere]">{r.model ?? '—'}{r.effort ? ` · esforço ${r.effort}` : ''}{r.mode ? ` · ${r.modeLabel ?? REVIEW_MODE_LABEL[r.mode] ?? r.mode}` : ''}</dd>
            {usage && <><dt className="text-muted-foreground">Uso</dt><dd className="m-0">{number(usage.turns)} passos · {number(usage.input + usage.cacheRead + usage.cacheWrite)} tokens de entrada ({number(usage.cacheRead)} do cache) · {number(usage.output)} de saída</dd></>}
            <dt className="text-muted-foreground">Registro de integridade</dt><dd className="m-0 font-mono text-xs [overflow-wrap:anywhere]">{r.docPath}</dd>
          </dl>
          {r.summary && <section><h3 className="mt-0 mb-2 text-sm font-normal">Resultado</h3><p className="m-0 whitespace-pre-line">{r.summary}</p></section>}
          {r.findings.length > 0 && (
            <section>
              <h3 className="mt-0 mb-2 text-sm font-normal">Achados ({r.findings.length})</h3>
              <ul className="m-0 list-none divide-y divide-border rounded-md border border-border p-0">
                {r.findings.map((f, index) => (
                  <li key={index} className="space-y-1 px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={SEVERITY[f.severity]?.[0] ?? 'neutral'}>{SEVERITY[f.severity]?.[1] ?? f.severity}</Badge>
                      <Badge tone={f.fixed ? 'success' : 'warning'}>{f.fixed ? 'Corrigido' : 'Pendente'}</Badge>
                      <span className="font-normal">{f.title}</span>
                    </div>
                    {f.file && <p className="m-0 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">{f.file}</p>}
                    {f.detail && <p className="m-0 whitespace-pre-line text-muted-foreground">{f.detail}</p>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {r.checks.length > 0 && (
            <section>
              <h3 className="mt-0 mb-2 text-sm font-normal">Verificações finais</h3>
              <ul className="m-0 list-none space-y-1 p-0">
                {r.checks.map((check) => (
                  <li key={check.key} className="flex items-center gap-2">
                    {check.ok ? <CircleCheck size="sm" className="text-success" aria-hidden /> : <CircleX size="sm" className="text-destructive" aria-hidden />}
                    <span>{check.label}</span><span className="sr-only">{check.ok ? 'passou' : 'falhou'}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section>
            <h3 className="mt-0 mb-2 text-sm font-normal">Arquivos alterados ({r.changedFiles.length})</h3>
            {r.changedFiles.length === 0 ? <EmptyState compact illustration="documents" title="Nenhum arquivo alterado" /> : (
              <ul className="m-0 list-none space-y-1 p-0">
                {r.changedFiles.map((file) => (
                  <li key={file}>
                    <button type="button" className="flex items-center gap-2 text-left hover:underline" aria-expanded={openFile === file} onClick={() => setOpenFile(openFile === file ? null : file)}>
                      <FileText size="xs" className="shrink-0 text-muted-foreground" aria-hidden /><span className="min-w-0 font-mono text-xs [overflow-wrap:anywhere]">{file}</span>
                    </button>
                    {openFile === file && <div className="mt-2"><DiffView reviewId={r.id} path={file} /></div>}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 mb-0 text-xs text-muted-foreground">Nada foi commitado nem publicado. Depois de conferir as alterações, faça o commit em <Link to={reviewsPath('repository')} onClick={onClose}>Revisões › Repositório</Link>.</p>
          </section>
          <section>
            <h3 className="mt-0 mb-2 text-sm font-normal">Registro</h3>
            <ReviewLog log={r.log} running={active} />
          </section>
        </div>
      )}
    </Modal>
  );
}
