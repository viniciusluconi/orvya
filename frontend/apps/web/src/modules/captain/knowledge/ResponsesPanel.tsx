import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  FormModal,
  FormStack,
  Pagination,
  Segmented,
  Skeleton,
  Textarea,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { CardList, CardMeta, KnowledgeCard } from './cards';
import { knowledgeApi, responsesKey, type KnowledgeResponse, type ResponseStatus } from './api';
import { RESPONSE_STATUS, useSave } from './useKnowledge';

type Filter = ResponseStatus | 'ALL';

interface Draft {
  id: string | null;
  question: string;
  answer: string;
}

/**
 * Perguntas e respostas da base: o que o Assistente realmente usa para responder. O que o Orvya tirou de um documento
 * entra como «esperando revisão» e só vai ao ar depois que alguém da equipe aprova — a base é da equipe, não da
 * máquina.
 */
export default function ResponsesPanel({ assistantId }: { assistantId: string }) {
  const { save, saving } = useSave();
  const [filter, setFilter] = useState<Filter>('PENDING');
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<KnowledgeResponse | null>(null);
  const q = useQuery({
    queryKey: responsesKey(assistantId, filter, page),
    queryFn: ({ signal }) =>
      knowledgeApi.responses(
        assistantId,
        { page, perPage: 25, ...(filter === 'ALL' ? {} : { status: filter }) },
        signal,
      ),
  });

  // A última pergunta da última página saiu do filtro (aprovada, recusada ou excluída): volta para a que ainda existe.
  const lastPage = Math.max(1, Math.ceil((q.data?.total ?? 0) / 25));
  useEffect(() => {
    if (q.data && page > lastPage) setPage(lastPage);
  }, [q.data, page, lastPage]);

  const keys = [responsesKey(assistantId, filter, page)];
  const invalidate = [['captain', 'responses', assistantId] as const, ...keys];
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const changeFilter = (next: Filter) => {
    setFilter(next);
    setPage(1);
  };

  const submit = async () => {
    if (!draft) return;
    const body = { question: draft.question, answer: draft.answer };
    const ok = await save(
      () =>
        draft.id
          ? knowledgeApi.updateResponse(draft.id, body)
          : knowledgeApi.createResponse(assistantId, body),
      draft.id ? 'Pergunta salva.' : 'Pergunta criada e no ar.',
      invalidate,
    );
    if (ok) setDraft(null);
  };

  if (q.isLoading) return <Skeleton height={200} />;
  if (q.isError || !q.data)
    return (
      <ErrorCard
        title="Não foi possível carregar as perguntas."
        error={q.error}
        onRetry={() => void q.refetch()}
      />
    );

  const { items, total, counts } = q.data;
  return (
    <>
      <Card
        flush
        title="Perguntas e respostas"
        meta={`${counts.approved} no ar · ${counts.pending} a revisar`}
        action={
          <div className="flex items-center gap-3">
            <Segmented
              value={filter}
              onChange={changeFilter}
              ariaLabel="Filtrar por situação"
              options={[
                { value: 'PENDING', label: `A revisar${counts.pending > 0 ? ` (${counts.pending})` : ''}` },
                { value: 'APPROVED', label: 'No ar' },
                { value: 'REJECTED', label: 'Recusadas' },
                { value: 'ALL', label: 'Todas' },
              ]}
            />
            <Button onClick={() => setDraft({ id: null, question: '', answer: '' })}>Nova pergunta</Button>
          </div>
        }
      >
        <div className="px-4 pb-4">
          <CardList
            label="Perguntas e respostas"
            empty={
              <EmptyState
                compact
                illustration="comments"
                title={filter === 'PENDING' ? 'Nada a revisar' : 'Nenhuma pergunta aqui'}
                description={
                  filter === 'PENDING'
                    ? 'Quando o Orvya tirar perguntas de um documento, elas aparecem aqui para a equipe aprovar.'
                    : undefined
                }
              />
            }
          >
            {items.map((r) => (
              <KnowledgeCard
                key={r.id}
                title={r.question}
                onOpen={() => setDraft({ id: r.id, question: r.question, answer: r.answer })}
                menuLabel={`Ações de «${r.question}»`}
                menu={[
                  {
                    label: 'Editar',
                    onClick: () => setDraft({ id: r.id, question: r.question, answer: r.answer }),
                  },
                  { label: 'Excluir', danger: true, onClick: () => setRemoving(r) },
                ]}
                body={<span className="line-clamp-5 text-sm text-muted-foreground">{r.answer}</span>}
                meta={
                  <>
                    <Badge
                      tone={
                        r.status === 'APPROVED' ? 'success' : r.status === 'REJECTED' ? 'neutral' : 'warning'
                      }
                    >
                      {RESPONSE_STATUS[r.status] ?? r.status}
                    </Badge>
                    <CardMeta
                      icon={r.documentTitle ? 'file-alt' : 'circle-user'}
                      title={r.documentTitle ?? undefined}
                    >
                      {r.documentTitle ?? 'Escrita pela equipe'}
                    </CardMeta>
                    {r.edited && <CardMeta icon="file-edit">Editada pela equipe</CardMeta>}
                    {r.status === 'APPROVED' ? (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          void save(
                            () => knowledgeApi.rejectResponse(r.id),
                            'Pergunta tirada do ar.',
                            invalidate,
                          )
                        }
                      >
                        Tirar do ar
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        onClick={() =>
                          void save(
                            () => knowledgeApi.approveResponse(r.id),
                            'Pergunta aprovada e no ar.',
                            invalidate,
                          )
                        }
                      >
                        Aprovar
                      </Button>
                    )}
                  </>
                }
              />
            ))}
          </CardList>
        </div>
        <Pagination page={page} pageSize={25} total={total} onPage={setPage} />
      </Card>

      <FormModal
        open={draft !== null}
        placement="drawer"
        onClose={() => setDraft(null)}
        title={draft?.id ? 'Editar pergunta' : 'Nova pergunta'}
        description="A resposta vai sair assim, com as suas palavras."
        confirmLabel={draft?.id ? 'Salvar' : 'Criar e publicar'}
        loading={saving}
        disabled={(draft?.question.trim().length ?? 0) < 5 || (draft?.answer.trim().length ?? 0) < 5}
        onConfirm={() => void submit()}
      >
        <FormStack>
          <Field label="Pergunta" htmlFor="response-question" hint="Como a pessoa costuma perguntar.">
            <Textarea
              id="response-question"
              rows={2}
              value={draft?.question ?? ''}
              onChange={(e) => set({ question: e.target.value })}
              placeholder="Como acompanho o meu processo?"
            />
          </Field>
          <Field label="Resposta" htmlFor="response-answer">
            <Textarea
              id="response-answer"
              rows={8}
              value={draft?.answer ?? ''}
              onChange={(e) => set({ answer: e.target.value })}
            />
          </Field>
        </FormStack>
      </FormModal>

      <FormModal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title="Excluir pergunta"
        description={removing ? `«${removing.question}» sai da base. Não tem como desfazer.` : ''}
        confirmLabel="Excluir"
        danger
        loading={saving}
        onConfirm={() => {
          if (!removing) return;
          void save(() => knowledgeApi.removeResponse(removing.id), 'Pergunta excluída.', invalidate).then(
            (ok) => {
              if (ok) setRemoving(null);
            },
          );
        }}
      />
    </>
  );
}
