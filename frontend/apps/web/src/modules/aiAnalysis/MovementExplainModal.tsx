import { useEffect, useState } from 'react';
import { Banner, Button, Field, Modal, Skeleton, Textarea, useConfirm, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { AiBlocked, AiCreditsHint, AiDisclaimer, AiFailed, AiNotes, AiPending } from './AiParts';
import { isPending, type MovementAiResult, useAiAnalysis, useRequestAiAnalysis, useSaveClientText, useUnpublishClientText } from './api';

const MAX = 3000;

/**
 * Explicação de um andamento para o cliente: a IA escreve em linguagem simples, o advogado revisa e edita, e só então
 * publica no Portal do Cliente (quem pode editar o processo). O andamento não compartilhado aparece no portal só com a
 * explicação; tirar do portal esconde de novo.
 */
export function MovementExplainModal({ movement, onClose }: { movement: { id: string; occurredAt: string; shareWithClient: boolean }; onClose: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const q = useAiAnalysis<MovementAiResult>('MOVEMENT_CLIENT', movement.id);
  const request = useRequestAiAnalysis<MovementAiResult>('MOVEMENT_CLIENT', movement.id);
  const save = useSaveClientText(movement.id);
  const unpublish = useUnpublishClientText(movement.id);
  const a = q.data?.analysis ?? null;
  const blocked = q.data?.blockedReason ?? null;
  const [text, setText] = useState<string | null>(null);
  const run = (refresh = false) => {
    setText(null);
    request.mutate(refresh, { onError: (e) => toast.error(errorMessage(e)) });
  };

  // Abriu sem explicação: pede uma (o item já explicado reaproveita a pronta).
  useEffect(() => {
    if (q.isSuccess && !q.data?.analysis && !q.data?.blockedReason && !request.isPending && !request.data) run();
  }, [q.isSuccess, q.data]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (text === null && a?.status === 'DONE') setText(a.clientText ?? a.result?.texto ?? '');
  }, [a?.id, a?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const published = !!a?.publishedAt;
  const value = text ?? '';
  const submit = async (publish: boolean) => {
    if (!a) return;
    if (publish && !published) {
      const ok = await confirm({
        title: 'Publicar no Portal do Cliente?',
        message: movement.shareWithClient
          ? 'O cliente passa a ver esta explicação junto com o andamento, no portal.'
          : 'O cliente passa a ver esta explicação no portal. O texto original do andamento continua sem compartilhar.',
        confirmLabel: 'Publicar',
      });
      if (!ok) return;
    }
    save.mutate(
      { analysisId: a.id, text: value, publish: publish || published },
      {
        onSuccess: () => toast.success(publish && !published ? 'Explicação publicada no Portal do Cliente.' : published ? 'Explicação atualizada no portal.' : 'Rascunho salvo.'),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  let body;
  if (q.isLoading || (!a && request.isPending)) body = <Skeleton count={3} height={18} />;
  else if (q.isError) body = <ErrorCard error={q.error} onRetry={() => q.refetch()} title="Não foi possível carregar a explicação." />;
  else if (blocked && !a) body = <AiBlocked reason={blocked} />;
  else if (!a)
    body = (
      <div className="stack-sm">
        <div>
          <Button onClick={() => run()} loading={request.isPending}>Explicar com IA</Button>
        </div>
        <AiCreditsHint kinds={['MOVEMENT_CLIENT']} />
      </div>
    );
  else if (isPending(a)) body = <AiPending label="Explicando o andamento com IA" />;
  else if (a.status === 'FAILED') body = <AiFailed analysis={a} onRetry={() => run(true)} retrying={request.isPending} />;
  else
    body = (
      <div className="stack">
        {blocked && <AiBlocked reason={blocked} />}
        {published && (
          <Banner tone="success" title="Publicada no Portal do Cliente">
            {`Em ${dateTime(a.publishedAt!)}${a.publishedByName ? `, por ${a.publishedByName}` : ''}. As alterações salvas aparecem para o cliente.`}
          </Banner>
        )}
        {a.result?.internalNote && (
          <Banner tone="warning" title="Antes de publicar">
            {a.result.internalNote}
          </Banner>
        )}
        {a.stale && <Banner tone="warning" title="O andamento mudou depois desta explicação" action={<Button variant="outline" size="sm" onClick={() => run(true)}>Explicar de novo</Button>} />}
        <Field label="Explicação para o cliente" htmlFor="ai-client-text" hint={`O cliente vê exatamente este texto. ${value.length.toLocaleString('pt-BR')} de ${MAX.toLocaleString('pt-BR')} caracteres.`}>
          <Textarea id="ai-client-text" rows={7} value={value} maxLength={MAX} disabled={!a.canPublish} onChange={(e) => setText(e.target.value)} />
        </Field>
        {!a.canPublish && <p className="m-0 text-sm text-muted-foreground">Só quem pode editar o processo publica a explicação no portal.</p>}
        <AiNotes notes={a.result?.notes} />
        <AiDisclaimer analysis={a} />
      </div>
    );

  const ready = a?.status === 'DONE' && !blocked;
  return (
    <Modal
      open
      onClose={onClose}
      title="Explicar andamento ao cliente"
      description={`Andamento de ${dateTime(movement.occurredAt)}`}
      size="medium"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {ready && <Button variant="ghost" loading={request.isPending} onClick={() => run(true)}>Gerar outra</Button>}
            {a?.status === 'DONE' && published && a.canPublish && (
              <Button variant="outline" loading={unpublish.isPending} onClick={() => unpublish.mutate(a.id, { onSuccess: () => toast.success('Explicação retirada do portal.'), onError: (e) => toast.error(errorMessage(e)) })}>
                Tirar do portal
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <Button variant="outline" onClick={onClose}>Fechar</Button>
            {ready && a.canPublish && !published && <Button variant="outline" loading={save.isPending} disabled={!value.trim()} onClick={() => submit(false)}>Salvar rascunho</Button>}
            {ready && a.canPublish && <Button loading={save.isPending} disabled={!value.trim()} onClick={() => submit(true)}>{published ? 'Salvar no portal' : 'Publicar no portal'}</Button>}
          </div>
        </div>
      }
    >
      {body}
    </Modal>
  );
}
