import { Fragment, useEffect } from 'react';
import { Button, Modal, Skeleton, Tooltip, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { errorMessage } from '@/lib/api';
import { AiDisclaimer, AiFailed, AiFeedback, AiNotes, AiPending, AiStale } from './AiParts';
import { type DocumentAiResult, type DocumentCitation, isPending, useAiAnalysis, useRequestAiAnalysis } from './api';

const pageLabel = (c: DocumentCitation) => (c.page ? (c.endPage ? `p. ${c.page}–${c.endPage}` : `p. ${c.page}`) : 'trecho');

/** Marcador de citação: a página (PDF) ou "trecho" (texto), com o texto citado ao passar o mouse ou focar. */
function Cite({ c }: { c: DocumentCitation }) {
  return (
    <Tooltip content={<span className="block max-w-80 whitespace-pre-wrap">“{c.quote}”</span>}>
      <button type="button" className="mx-0.5 inline-flex cursor-help items-center rounded-sm border border-border px-1 align-baseline text-xs text-primary-text tabular-nums" aria-label={`Citação, ${pageLabel(c)}: ${c.quote}`}>
        {pageLabel(c)}
      </button>
    </Tooltip>
  );
}

/**
 * Leitura com IA de um documento: resumo, partes, valores, datas e pontos de atenção, cada afirmação com o trecho e a
 * página citados. A leitura só começa quando a pessoa pede.
 */
export function DocumentAiModal({ document, onClose }: { document: { id: string; description: string }; onClose: () => void }) {
  const toast = useToast();
  const q = useAiAnalysis<DocumentAiResult>('DOCUMENT', document.id);
  const request = useRequestAiAnalysis<DocumentAiResult>('DOCUMENT', document.id);
  const run = (refresh = false) => request.mutate(refresh, { onError: (e) => toast.error(errorMessage(e)) });
  const a = q.data;
  // Aberto pelo botão da linha: sem análise anterior, pede uma (a pronta é reaproveitada sem nova chamada).
  useEffect(() => {
    if (q.isSuccess && q.data === null && !request.isPending && !request.data) run();
  }, [q.isSuccess, q.data]); // eslint-disable-line react-hooks/exhaustive-deps

  let body;
  if (q.isLoading) body = <Skeleton count={4} height={18} />;
  else if (q.isError) body = <ErrorCard error={q.error} onRetry={() => q.refetch()} title="Não foi possível carregar a leitura com IA." />;
  else if (!a)
    body = (
      <div className="stack-sm">
        <p className="m-0 text-sm text-muted-foreground">A IA lê o documento e organiza o resumo, as partes, os valores, as datas e os pontos de atenção, com o trecho e a página de cada informação.</p>
        <div>
          <Button loading={request.isPending} onClick={() => run()}>Ler com IA</Button>
        </div>
      </div>
    );
  else if (isPending(a)) body = <AiPending />;
  else if (a.status === 'FAILED') body = <AiFailed analysis={a} onRetry={() => run(true)} retrying={request.isPending} />;
  else if (a.result)
    body = (
      <div className="stack">
        {a.stale && <AiStale onRefresh={() => run(true)} refreshing={request.isPending} />}
        {a.result.sections.map((s, i) => (
          <section key={i} className="stack-sm">
            <h3 className="m-0 text-base font-normal">{s.title}</h3>
            <p className="m-0 text-sm leading-[1.6] whitespace-pre-wrap">
              {s.parts.map((p, j) => (
                <Fragment key={j}>
                  {p.text}
                  {p.citations.map((c, k) => <Cite key={k} c={c} />)}
                </Fragment>
              ))}
            </p>
          </section>
        ))}
        {a.result.citedParts === 0 && <p className="m-0 text-sm text-muted-foreground">A leitura não trouxe citações: confira cada informação no documento.</p>}
        <AiNotes notes={a.result.notes} />
        <AiDisclaimer analysis={a} />
      </div>
    );

  return (
    <Modal
      open
      onClose={onClose}
      title="Leitura com IA"
      description={document.description}
      placement="drawer"
      size="medium"
      headerActions={a?.status === 'DONE' ? <AiFeedback analysis={a} kind="DOCUMENT" subjectId={document.id} /> : undefined}
      footer={
        <div className="flex w-full flex-wrap justify-between gap-2">
          {a && (a.status === 'DONE' || a.status === 'FAILED') ? <Button variant="ghost" loading={request.isPending} onClick={() => run(true)}>Ler de novo</Button> : <span />}
          <Button variant="outline" onClick={onClose}>Fechar</Button>
        </div>
      }
    >
      {body}
    </Modal>
  );
}
