import { useEffect, useState } from 'react';
import { Button, Field, Modal, Skeleton, Textarea, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { ApiError, errorMessage } from '@/lib/api';
import { AiBlocked, AiDisclaimer, AiFailed, AiFeedback, AiNotes, AiPending } from './AiParts';
import { AiSectionsView } from './AiSections';
import { type CaseLawAiResult, isPending, useAiAnalysis, useRequestAiAnalysis } from './api';

/**
 * Pesquisa de jurisprudência com IA (fase 3): a busca roda só em sites oficiais (jus.br e a legislação no planalto.gov.br)
 * e cada julgado vem com o link da fonte. Os dados do cliente não entram nas buscas.
 */
export function CaseLawModal({ matterId, onClose }: { matterId: string; onClose: () => void }) {
  const toast = useToast();
  const q = useAiAnalysis<CaseLawAiResult>('CASE_LAW', matterId);
  const request = useRequestAiAnalysis<CaseLawAiResult>('CASE_LAW', matterId);
  const a = q.data?.analysis ?? null;
  const blocked = q.data?.blockedReason ?? null;
  const [question, setQuestion] = useState('');
  const [editing, setEditing] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (editing === null && q.isSuccess) setEditing(!q.data?.analysis);
  }, [q.isSuccess, q.data, editing]);

  const search = () => {
    if (question.trim().length < 10) {
      setError('Escreva a pergunta com ao menos 10 caracteres.');
      return;
    }
    setError(null);
    request.mutate(
      { refresh: true, options: { question } },
      {
        onSuccess: () => setEditing(false),
        onError: (e) => {
          if (e instanceof ApiError && e.fieldErrors['options.question']) setError(e.fieldErrors['options.question']);
          toast.error(errorMessage(e));
        },
      },
    );
  };
  const again = () => {
    setQuestion(String(a?.options?.question ?? ''));
    setEditing(true);
  };

  let body;
  if (q.isLoading || editing === null) body = <Skeleton count={3} height={18} />;
  else if (q.isError) body = <ErrorCard error={q.error} onRetry={() => q.refetch()} title="Não foi possível carregar a pesquisa." />;
  else if (blocked) body = <AiBlocked reason={blocked} />;
  else if (editing)
    body = (
      <div className="stack">
        <Field label="O que você quer saber" htmlFor="ai-caselaw-question" error={error ?? undefined} hint="Escreva a tese, sem nomes nem dados do cliente. Exemplo: prescrição intercorrente na execução fiscal após a Lei 14.195/2021 no STJ.">
          <Textarea id="ai-caselaw-question" rows={4} maxLength={1000} value={question} invalid={!!error} onChange={(e) => setQuestion(e.target.value)} />
        </Field>
        <p className="m-0 text-sm text-muted-foreground">A busca roda só em sites oficiais (tribunais e conselhos em jus.br e a legislação em planalto.gov.br), e cada julgado vem com o link da fonte.</p>
      </div>
    );
  else if (!a) body = null;
  else if (isPending(a)) body = <AiPending />;
  else if (a.status === 'FAILED') body = <AiFailed analysis={a} onRetry={again} />;
  else if (a.result) {
    const r = a.result;
    body = (
      <div className="stack">
        {a.options?.question ? <p className="m-0 text-sm text-muted-foreground">Pergunta: {String(a.options.question)}</p> : null}
        <AiSectionsView sections={r.sections} />
        {r.sources.length > 0 && (
          <div className="stack-sm">
            <strong className="text-sm">Fontes oficiais consultadas</strong>
            <ul className="m-0 list-none space-y-1 p-0 text-sm">
              {r.sources.map((s) => (
                <li key={s.url}>
                  <a className="text-primary-text hover:underline" href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a>
                </li>
              ))}
            </ul>
          </div>
        )}
        <AiNotes notes={r.notes} />
        <AiDisclaimer analysis={a} />
      </div>
    );
  }

  const done = !editing && a?.status === 'DONE';
  return (
    <Modal
      open
      onClose={onClose}
      title="Pesquisa de jurisprudência com IA"
      description="Só em sites oficiais, com a fonte de cada julgado."
      placement="drawer"
      size="medium"
      headerActions={done && a ? <AiFeedback analysis={a} kind="CASE_LAW" subjectId={matterId} /> : undefined}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div>{!editing && !blocked && a && !isPending(a) && <Button variant="ghost" onClick={again}>Nova pesquisa</Button>}</div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={onClose}>Fechar</Button>
            {editing && !blocked && <Button loading={request.isPending} onClick={search}>Pesquisar</Button>}
          </div>
        </div>
      }
    >
      {body}
    </Modal>
  );
}
