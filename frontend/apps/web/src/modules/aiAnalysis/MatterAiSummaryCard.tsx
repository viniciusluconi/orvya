import { Button, Card, Skeleton, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { errorMessage } from '@/lib/api';
import { date } from '@/lib/format';
import { AiBlocked, AiDisclaimer, AiFailed, AiFeedback, AiList, AiNotes, AiPending, AiStale } from './AiParts';
import { isPending, type MatterAiResult, useAiAnalysis, useRequestAiAnalysis } from './api';

/**
 * Resumo com IA do processo, no topo da visão geral: do que trata, em que pé está, a linha do tempo dos marcos, os
 * próximos passos e os pontos de atenção, a partir do cadastro, dos andamentos e das publicações. Só roda quando a
 * pessoa pede; andamento novo deixa o resumo marcado como desatualizado.
 */
export function MatterAiSummaryCard({ matterId }: { matterId: string }) {
  const toast = useToast();
  const q = useAiAnalysis<MatterAiResult>('MATTER_SUMMARY', matterId);
  const request = useRequestAiAnalysis<MatterAiResult>('MATTER_SUMMARY', matterId);
  const run = (refresh = false) => request.mutate(refresh, { onError: (e) => toast.error(errorMessage(e)) });
  const a = q.data?.analysis ?? null;
  const blocked = q.data?.blockedReason ?? null;
  const done = a?.status === 'DONE' && a.result;

  let body;
  if (q.isLoading) body = <Skeleton count={3} height={18} />;
  else if (q.isError) body = <ErrorCard error={q.error} onRetry={() => q.refetch()} title="Não foi possível carregar o resumo com IA." />;
  else if (blocked) body = <AiBlocked reason={blocked} />;
  else if (!a)
    body = (
      <div className="stack-sm">
        <p className="m-0 text-sm text-muted-foreground">Um resumo do processo a partir do cadastro, dos andamentos e das publicações, com a linha do tempo e os pontos de atenção.</p>
        <div>
          <Button size="sm" loading={request.isPending} onClick={() => run()}>Gerar resumo com IA</Button>
        </div>
      </div>
    );
  else if (isPending(a)) body = <AiPending />;
  else if (a.status === 'FAILED') body = <AiFailed analysis={a} onRetry={() => run(true)} retrying={request.isPending} />;
  else if (done) {
    const r = a.result!;
    body = (
      <div className="stack">
        {a.stale && <AiStale onRefresh={() => run(true)} refreshing={request.isPending} />}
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
        <AiDisclaimer analysis={a} />
      </div>
    );
  }

  return (
    <Card
      title="Resumo com IA"
      action={done && !blocked ? (
        <div className="flex items-center gap-1">
          <AiFeedback analysis={a!} kind="MATTER_SUMMARY" subjectId={matterId} />
          <Button variant="link" size="sm" loading={request.isPending} onClick={() => run(true)}>Atualizar</Button>
        </div>
      ) : undefined}
    >
      {body}
    </Card>
  );
}
