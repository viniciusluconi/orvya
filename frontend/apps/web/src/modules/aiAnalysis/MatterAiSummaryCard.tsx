import { useState } from 'react';
import { Button, Card, Modal, Skeleton, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { errorMessage } from '@/lib/api';
import { date } from '@/lib/format';
import { AiBlocked, AiCreditsHint, AiDisclaimer, AiFailed, AiFeedback, AiList, AiNotes, AiPending, AiStale } from './AiParts';
import { type AiAnalysis, isPending, type MatterAiResult, useAiAnalysis, useRequestAiAnalysis } from './api';

/**
 * Resumo com IA do processo, na coluna lateral da visão geral: o card só tem o botão, e o resumo (do que trata, em que pé
 * está, a linha do tempo dos marcos, os próximos passos e os pontos de atenção, a partir do cadastro, dos andamentos e das
 * publicações) abre numa gaveta. Só roda quando a pessoa pede; andamento novo deixa o resumo marcado como desatualizado.
 */
export function MatterAiSummaryCard({ matterId }: { matterId: string }) {
  const toast = useToast();
  const q = useAiAnalysis<MatterAiResult>('MATTER_SUMMARY', matterId);
  const request = useRequestAiAnalysis<MatterAiResult>('MATTER_SUMMARY', matterId);
  const [open, setOpen] = useState(false);
  const run = (refresh = false) => request.mutate(refresh, { onError: (e) => toast.error(errorMessage(e)) });
  const a = q.data?.analysis ?? null;
  const blocked = q.data?.blockedReason ?? null;

  let body;
  if (q.isLoading) body = <Skeleton count={2} height={18} />;
  else if (q.isError) body = <ErrorCard error={q.error} onRetry={() => q.refetch()} title="Não foi possível carregar o resumo com IA." />;
  else if (blocked) body = <AiBlocked reason={blocked} />;
  else
    body = (
      <div className="stack-sm">
        <p className="m-0 text-sm text-muted-foreground">Linha do tempo e pontos de atenção, a partir do cadastro, dos andamentos e das publicações.</p>
        <div>
          {a
            ? <Button size="sm" onClick={() => setOpen(true)}>Ver resumo</Button>
            : <Button size="sm" loading={request.isPending} onClick={() => { run(); setOpen(true); }}>Gerar resumo com IA</Button>}
        </div>
        {!a && <AiCreditsHint kinds={['MATTER_SUMMARY']} />}
      </div>
    );

  return (
    <Card title="Resumo com IA">
      {body}
      {open && <MatterAiSummaryModal matterId={matterId} analysis={a} refreshing={request.isPending} onRefresh={() => run(true)} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function MatterAiSummaryModal({ matterId, analysis: a, refreshing, onRefresh, onClose }: {
  matterId: string;
  analysis: AiAnalysis<MatterAiResult> | null;
  refreshing: boolean;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const done = a?.status === 'DONE' && a.result ? a : null;

  let body;
  if (!a || isPending(a)) body = <AiPending label="Resumindo o processo com IA" />;
  else if (a.status === 'FAILED') body = <AiFailed analysis={a} onRetry={onRefresh} retrying={refreshing} />;
  else if (done) {
    const r = done.result!;
    body = (
      <div className="stack">
        {done.stale && <AiStale onRefresh={onRefresh} refreshing={refreshing} />}
        {r.summary && <p className="m-0 text-sm">{r.summary}</p>}
        {r.current && (
          <p className="m-0 text-sm">
            <strong>Situação atual: </strong>
            {r.current}
          </p>
        )}
        {r.timeline.length > 0 && (
          <div className="stack-sm">
            <strong className="text-sm">Linha do tempo</strong>
            <ol className="m-0 list-none space-y-1.5 border-l-3 border-border p-0 pl-3 text-sm">
              {r.timeline.map((t, i) => (
                <li key={i}>
                  <span className="text-muted-foreground tabular-nums">{t.date ? date(t.date) : 'Sem data'}</span> · {t.event}
                </li>
              ))}
            </ol>
          </div>
        )}
        <AiList title="Próximos passos" items={r.nextSteps} />
        <AiList title="Pontos de atenção" items={r.attention} />
        <AiNotes notes={r.notes} />
        <AiDisclaimer analysis={done} />
      </div>
    );
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Resumo com IA"
      placement="drawer"
      size="medium"
      headerActions={done ? <AiFeedback analysis={done} kind="MATTER_SUMMARY" subjectId={matterId} /> : undefined}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div>{done && <Button variant="ghost" loading={refreshing} onClick={onRefresh}>Atualizar</Button>}</div>
          <Button variant="outline" onClick={onClose}>Fechar</Button>
        </div>
      }
    >
      {body}
    </Modal>
  );
}
