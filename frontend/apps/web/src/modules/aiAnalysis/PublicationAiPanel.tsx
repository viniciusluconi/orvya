import { useEffect } from 'react';
import { Badge, Button, Skeleton, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { errorMessage } from '@/lib/api';
import { date, dateTime } from '@/lib/format';
import { AiBlocked, AiCreditsHint, AiDisclaimer, AiFailed, AiFeedback, AiList, AiNotes, AiPending, AiStale } from './AiParts';
import { isPending, LEVEL_LABEL, type PublicationAiResult, useAiAnalysis, useRequestAiAnalysis } from './api';

const URGENCY_TONE = { ALTA: 'danger', MEDIA: 'warning', BAIXA: 'neutral' } as const;

/**
 * Análise com IA de uma publicação, aberta na própria linha da lista: resumo, ato, providência, prazo e audiência
 * sugeridos (o vencimento vem calculado pelo servidor) e pontos de atenção. "Adicionar atividades" abre o formulário de
 * sempre com as sugestões marcadas para revisão; nada é criado sem salvar.
 */
export function PublicationAiPanel({ publicationId, canAssign, onAssign }: { publicationId: string; canAssign: boolean; onAssign: (r: PublicationAiResult) => void }) {
  const toast = useToast();
  const q = useAiAnalysis<PublicationAiResult>('PUBLICATION', publicationId);
  const request = useRequestAiAnalysis<PublicationAiResult>('PUBLICATION', publicationId);
  const run = (refresh = false) => request.mutate(refresh, { onError: (e) => toast.error(errorMessage(e)) });
  const a = q.data?.analysis ?? null;
  const blocked = q.data?.blockedReason ?? null;
  // Aberto pelo botão da linha: sem análise anterior, pede uma (a pronta é reaproveitada sem nova chamada).
  useEffect(() => {
    if (q.isSuccess && !q.data?.analysis && !q.data?.blockedReason && !request.isPending && !request.data) run();
  }, [q.isSuccess, q.data]); // eslint-disable-line react-hooks/exhaustive-deps

  let body;
  if (q.isLoading) body = <Skeleton count={2} height={20} />;
  else if (q.isError) body = <ErrorCard error={q.error} onRetry={() => q.refetch()} title="Não foi possível carregar a análise com IA." />;
  else if (blocked && !a) body = <AiBlocked reason={blocked} />;
  else if (!a)
    body = (
      <div className="stack-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" loading={request.isPending} onClick={() => run()}>Analisar com IA</Button>
          <span className="text-sm text-muted-foreground">Resumo, providência e prazo sugerido, para você conferir.</span>
        </div>
        <AiCreditsHint kinds={['PUBLICATION']} />
      </div>
    );
  else if (isPending(a)) body = <AiPending label="Analisando a publicação com IA" />;
  else if (a.status === 'FAILED') body = <AiFailed analysis={a} onRetry={() => run(true)} retrying={request.isPending} />;
  else if (a.result) {
    const r = a.result;
    body = (
      <div className="stack-sm">
        {a.stale && <AiStale onRefresh={() => run(true)} refreshing={request.isPending} />}
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="primary">{r.actLabel}</Badge>
          {r.actDescription && <span className="text-sm">{r.actDescription}</span>}
          <Badge tone={URGENCY_TONE[r.urgency]}>Urgência {LEVEL_LABEL[r.urgency].toLowerCase()}</Badge>
          <Badge tone={r.confidence === 'ALTA' ? 'success' : r.confidence === 'MEDIA' ? 'caution' : 'warning'}>Confiança {LEVEL_LABEL[r.confidence].toLowerCase()}</Badge>
        </div>
        {r.summary && <p className="m-0 text-sm">{r.summary}</p>}
        {r.action && (
          <p className="m-0 text-sm">
            <strong>Providência: </strong>
            {r.action}
          </p>
        )}
        {r.suggestions.length > 0 && (
          <div className="stack-sm">
            <strong className="text-sm">Sugestões para a agenda</strong>
            <ul className="m-0 list-none space-y-1 p-0 text-sm">
              {r.suggestions.map((s, i) => (
                <li key={i}>
                  <span className="font-normal">{s.title}</span>
                  {s.dueDate ? ` · vence em ${date(s.dueDate)}` : s.startAt ? ` · ${dateTime(s.startAt)}` : ''}
                  {s.reason && <span className="block text-xs text-muted-foreground">{s.reason}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        <AiList title="Pontos de atenção" items={r.attention} />
        <AiNotes notes={r.notes} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {canAssign && (
              <Button size="sm" onClick={() => onAssign(r)}>
                {r.suggestions.length ? 'Adicionar atividades sugeridas' : 'Adicionar atividade'}
              </Button>
            )}
            <Button size="sm" variant="ghost" loading={request.isPending} onClick={() => run(true)}>Refazer</Button>
          </div>
          <AiFeedback analysis={a} kind="PUBLICATION" subjectId={publicationId} />
        </div>
        <AiDisclaimer analysis={a} />
      </div>
    );
  }

  return (
    <section aria-label="Análise com IA da publicação" className={a && isPending(a) ? 'min-w-0' : 'min-w-0 rounded-md border border-border bg-muted/40 p-3 [overflow-wrap:anywhere]'}>
      {body}
    </section>
  );
}
