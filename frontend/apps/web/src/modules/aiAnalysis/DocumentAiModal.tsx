import { useEffect } from 'react';
import { Button, Modal, Skeleton, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { errorMessage } from '@/lib/api';
import { AiBlocked, AiDisclaimer, AiFailed, AiFeedback, AiNotes, AiPending, AiStale, CaseLawFlags } from './AiParts';
import { AiSectionsView } from './AiSections';
import { type DocumentAiResult, isPending, useAiAnalysis, useRequestAiAnalysis } from './api';

const TEXT = {
  DOCUMENT: {
    title: 'Leitura com IA',
    intro: 'A IA lê o documento e organiza o resumo, as partes, os valores, as datas e os pontos de atenção, com o trecho e a página de cada informação.',
    start: 'Ler com IA',
    again: 'Ler de novo',
    error: 'Não foi possível carregar a leitura com IA.',
  },
  DOCUMENT_REVIEW: {
    title: 'Revisão de peça com IA',
    intro: 'A IA revisa a peça como um revisor antes do protocolo: pontos a corrigir, pedidos e fundamentos, datas, valores e partes, citações a conferir e linguagem, com o trecho de cada apontamento.',
    start: 'Revisar com IA',
    again: 'Revisar de novo',
    error: 'Não foi possível carregar a revisão com IA.',
  },
} as const;

/**
 * Leitura ou revisão com IA de um documento, cada afirmação com o trecho e a página citados. Aberto pelo botão da lista,
 * pede a análise quando ainda não há uma (a pronta é reaproveitada sem nova chamada).
 */
export function DocumentAiModal({ document, kind = 'DOCUMENT', onClose }: { document: { id: string; description: string }; kind?: 'DOCUMENT' | 'DOCUMENT_REVIEW'; onClose: () => void }) {
  const toast = useToast();
  const t = TEXT[kind];
  const q = useAiAnalysis<DocumentAiResult>(kind, document.id);
  const request = useRequestAiAnalysis<DocumentAiResult>(kind, document.id);
  const run = (refresh = false) => request.mutate(refresh, { onError: (e) => toast.error(errorMessage(e)) });
  const a = q.data?.analysis ?? null;
  const blocked = q.data?.blockedReason ?? null;
  useEffect(() => {
    if (q.isSuccess && !q.data?.analysis && !q.data?.blockedReason && !request.isPending && !request.data) run();
  }, [q.isSuccess, q.data]); // eslint-disable-line react-hooks/exhaustive-deps

  let body;
  if (q.isLoading) body = <Skeleton count={4} height={18} />;
  else if (q.isError) body = <ErrorCard error={q.error} onRetry={() => q.refetch()} title={t.error} />;
  else if (blocked && !a) body = <AiBlocked reason={blocked} />;
  else if (!a)
    body = (
      <div className="stack-sm">
        <p className="m-0 text-sm text-muted-foreground">{t.intro}</p>
        <div>
          <Button loading={request.isPending} onClick={() => run()}>{t.start}</Button>
        </div>
      </div>
    );
  else if (isPending(a)) body = <AiPending />;
  else if (a.status === 'FAILED') body = <AiFailed analysis={a} onRetry={blocked ? undefined : () => run(true)} retrying={request.isPending} />;
  else if (a.result)
    body = (
      <div className="stack">
        {blocked && <AiBlocked reason={blocked} />}
        {a.stale && !blocked && <AiStale onRefresh={() => run(true)} refreshing={request.isPending} />}
        <AiSectionsView sections={a.result.sections} />
        {a.result.citedParts === 0 && <p className="m-0 text-sm text-muted-foreground">A análise não trouxe citações: confira cada informação no documento.</p>}
        <CaseLawFlags flags={a.result.flags} />
        <AiNotes notes={a.result.notes} />
        <AiDisclaimer analysis={a} />
      </div>
    );

  return (
    <Modal
      open
      onClose={onClose}
      title={t.title}
      description={document.description}
      placement="drawer"
      size="medium"
      headerActions={a?.status === 'DONE' ? <AiFeedback analysis={a} kind={kind} subjectId={document.id} /> : undefined}
      footer={
        <div className="flex w-full flex-wrap justify-between gap-2">
          {a && !blocked && (a.status === 'DONE' || a.status === 'FAILED') ? <Button variant="ghost" loading={request.isPending} onClick={() => run(true)}>{t.again}</Button> : <span />}
          <Button variant="outline" onClick={onClose}>Fechar</Button>
        </div>
      }
    >
      {body}
    </Modal>
  );
}
