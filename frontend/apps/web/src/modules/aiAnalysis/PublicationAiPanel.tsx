import { useEffect } from 'react';
import { AiButton, Badge, Button, Icon, Skeleton, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { errorMessage } from '@/lib/api';
import { date, dateTime } from '@/lib/format';
import { AiBlocked, AiCreditsHint, AiDisclaimer, AiFailed, AiFeedback, AiList, AiNotes, AiPending, AiStale } from './AiParts';
import { isPending, LEVEL_LABEL, type PublicationAiResult, useAiAnalysis, useRequestAiAnalysis } from './api';

const URGENCY_TONE = { ALTA: 'danger', MEDIA: 'warning', BAIXA: 'neutral' } as const;

/**
 * Análise com IA da publicação, no bloco da página da publicação (fixo, na cor da IA, com o espaçamento, o raio e o
 * título dos cartões): resumo, ato, providência, prazo e audiência sugeridos (o vencimento vem calculado pelo servidor)
 * e pontos de atenção. "Adicionar atividade" abre o formulário de sempre com as sugestões preenchidas; nada é criado sem
 * salvar. `autoRun` (chegou pelo "Analisar com IA" da lista) pede a análise quando não há uma; sem ele, o pedido espera
 * o clique, porque só abrir a publicação não deve gastar créditos. Enquanto a IA trabalha, o carregamento da IA ocupa o
 * corpo do bloco.
 */
export function PublicationAiCard({ publicationId, canAssign, onAssign, autoRun = false }: { publicationId: string; canAssign: boolean; onAssign: (r: PublicationAiResult) => void; autoRun?: boolean }) {
  const toast = useToast();
  const q = useAiAnalysis<PublicationAiResult>('PUBLICATION', publicationId);
  const request = useRequestAiAnalysis<PublicationAiResult>('PUBLICATION', publicationId);
  const run = (refresh = false) => request.mutate(refresh, { onError: (e) => toast.error(errorMessage(e)) });
  const a = q.data?.analysis ?? null;
  const blocked = q.data?.blockedReason ?? null;
  // Chegou pelo "Analisar com IA" da lista: sem análise anterior, pede uma (a pronta é reaproveitada sem nova chamada).
  const willRun = autoRun && q.isSuccess && !a && !blocked && !request.isPending && !request.data && !request.isError;
  useEffect(() => {
    if (willRun) run();
  }, [willRun]); // eslint-disable-line react-hooks/exhaustive-deps


  let body;
  // Pedida e ainda sem resposta (inclusive antes do pedido sair): o carregamento da IA no corpo do bloco, sem moldura.
  if (willRun || (request.isPending && !a) || (a && isPending(a))) body = <AiPending bare label="Analisando a publicação com IA" />;
  else if (q.isLoading) body = <Skeleton count={2} height={20} />;
  else if (q.isError) body = <ErrorCard error={q.error} onRetry={() => q.refetch()} title="Não foi possível carregar a análise com IA." />;
  else if (blocked && !a) body = <AiBlocked reason={blocked} />;
  else if (!a)
    body = (
      <div className="stack-sm">
        <div className="flex flex-wrap items-center gap-2">
          <AiButton loading={request.isPending} onClick={() => run()}>Analisar com IA</AiButton>
          <span className="text-sm text-muted-foreground">Resumo, providência e prazo sugerido, para você conferir.</span>
        </div>
        <AiCreditsHint kinds={['PUBLICATION']} />
      </div>
    );
  else if (a.status === 'FAILED') body = <AiFailed analysis={a} onRetry={() => run(true)} retrying={request.isPending} />;
  else if (a.result) {
    const r = a.result;
    body = (
      <div className="stack-sm">
        {a.stale && <AiStale onRefresh={() => run(true)} refreshing={request.isPending} />}
        {r.actDescription && <p className="m-0 text-sm">{r.actDescription}</p>}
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
        {/* Só com atividade sugerida pela IA: o formulário abre com elas preenchidas, para conferir antes de salvar. */}
        {canAssign && r.suggestions.length > 0 && (
          <Button size="sm" className="self-start" onClick={() => onAssign(r)}>
            {r.suggestions.length > 1 ? 'Adicionar atividades' : 'Adicionar atividade'}
          </Button>
        )}
        {/* O aviso "Gerado por IA" e a avaliação na mesma linha, a avaliação à direita. */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <AiDisclaimer analysis={a} />
          <AiFeedback analysis={a} kind="PUBLICATION" subjectId={publicationId} />
        </div>
      </div>
    );
  }

  return (
    <section aria-labelledby="publication-ai-title" className="flex min-w-0 flex-col gap-5 rounded-lg border border-ai-violet/20 bg-ai-violet/5 p-5 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 id="publication-ai-title" className="m-0 flex items-center gap-2 font-heading text-base font-semibold text-ai-violet [&_:is(svg,[data-symbol])]:size-5">
          <Icon name="sparkles" gradient="ai" aria-hidden />
          Análise com IA
        </h3>
        <PublicationAiBadges publicationId={publicationId} />
      </div>
      {body}
    </section>
  );
}

/**
 * Urgência e confiança da análise pronta, ao lado do título "Análise com IA". Lê a mesma consulta do painel (só leitura,
 * sem custo).
 */
function PublicationAiBadges({ publicationId }: { publicationId: string }) {
  const q = useAiAnalysis<PublicationAiResult>('PUBLICATION', publicationId);
  const r = q.data?.analysis?.status === 'DONE' ? q.data.analysis.result : null;
  if (!r) return null;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Badge tone={URGENCY_TONE[r.urgency]}>Urgência {LEVEL_LABEL[r.urgency].toLowerCase()}</Badge>
      <Badge tone={r.confidence === 'ALTA' ? 'success' : r.confidence === 'MEDIA' ? 'caution' : 'warning'}>Confiança {LEVEL_LABEL[r.confidence].toLowerCase()}</Badge>
    </span>
  );
}
