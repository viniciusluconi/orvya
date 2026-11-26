import { Button, Modal, Skeleton, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { errorMessage } from '@/lib/api';
import { AiBlocked, AiConfirm, AiDisclaimer, AiFailed, AiFeedback, AiNotes, AiPending, AiStale, CaseLawFlags } from './AiParts';
import { AiSectionsView } from './AiSections';
import { type DocumentAiResult, isPending, useAiAnalysis, useRequestAiAnalysis } from './api';

const TEXT = {
  DOCUMENT: {
    title: 'Leitura com IA',
    intro: 'Resumo, partes, valores, datas e pontos de atenção, com o trecho e a página de cada informação.',
    confirm: 'Começar a leitura com IA?',
    start: 'Começar leitura',
    pending: 'Lendo o documento com IA',
    again: 'Ler de novo',
    error: 'Não foi possível carregar a leitura com IA.',
  },
  DOCUMENT_REVIEW: {
    title: 'Revisão de peça com IA',
    intro: 'Pontos a corrigir, pedidos e fundamentos, datas, valores, partes, citações e linguagem, com o trecho de cada apontamento.',
    confirm: 'Começar a revisão com IA?',
    start: 'Começar revisão',
    pending: 'Revisando a peça com IA',
    again: 'Revisar de novo',
    error: 'Não foi possível carregar a revisão com IA.',
  },
} as const;

/**
 * Leitura ou revisão com IA de um documento, cada afirmação com o trecho e a página citados, no painel lateral aberto pelo
 * botão da lista. Sem análise anterior, o painel pergunta antes de começar (`AiConfirm`): nada vai à IA sem o clique em
 * "Começar". A análise pronta é reaproveitada sem nova chamada.
 */
export function DocumentAiModal({ document, kind = 'DOCUMENT', onClose }: { document: { id: string; description: string }; kind?: 'DOCUMENT' | 'DOCUMENT_REVIEW'; onClose: () => void }) {
  const toast = useToast();
  const t = TEXT[kind];
  const q = useAiAnalysis<DocumentAiResult>(kind, document.id);
  const request = useRequestAiAnalysis<DocumentAiResult>(kind, document.id);
  const run = (refresh = false) => request.mutate(refresh, { onError: (e) => toast.error(errorMessage(e)) });
  const a = q.data?.analysis ?? null;
  const blocked = q.data?.blockedReason ?? null;
  // A pergunta antes de começar já traz "Começar" e "Cancelar": o rodapé fica sem botões enquanto ela está na tela.
  const confirming = q.isSuccess && !a && !blocked && !request.isPending && !request.isSuccess;
  let body;
  if (q.isLoading) body = <Skeleton count={4} height={18} />;
  else if (q.isError) body = <ErrorCard error={q.error} onRetry={() => q.refetch()} title={t.error} />;
  else if (blocked && !a) body = <AiBlocked reason={blocked} />;
  else if (!a)
    body = request.isPending || request.isSuccess
      ? <AiPending label={t.pending} />
      : <AiConfirm title={t.confirm} intro={t.intro} kinds={[kind]} startLabel={t.start} starting={request.isPending} onStart={() => run()} onCancel={onClose} />;
  else if (isPending(a)) body = <AiPending label={t.pending} />;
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
      footer={confirming ? undefined : (
        <div className="flex w-full flex-wrap justify-between gap-2">
          {a && !blocked && (a.status === 'DONE' || a.status === 'FAILED') ? <Button variant="ghost" loading={request.isPending} onClick={() => run(true)}>{t.again}</Button> : <span />}
          <Button variant="outline" onClick={onClose}>Fechar</Button>
        </div>
      )}
    >
      {body}
    </Modal>
  );
}
