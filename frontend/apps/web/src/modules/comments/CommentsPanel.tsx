import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { EmptyState, IconButton, Icon, MentionInput, Skeleton, useConfirm, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { useMembers } from '@/lib/lookups';
import { commentsKey, useComments, type CommentEntity, type RecordComment } from './api';

/** Comentários devolvidos pela API (os mais recentes), como `CommentsService::MAX_LIST`. */
const MAX_LIST = 500;

/**
 * Comentários da equipe no processo, no atendimento ou no contato. "@" menciona um colega, que recebe o aviso se vê o
 * registro; o responsável e quem segue também são avisados.
 */
export function CommentsPanel({ entity, id }: { entity: CommentEntity; id: string }) {
  const perms = usePerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const list = useComments(entity, id);
  const { members } = useMembers();
  const [text, setText] = useState('');
  const [mentions, setMentions] = useState<string[]>([]);
  // A barra de menção é controlada pelo texto; uma chave nova a limpa depois do envio.
  const [round, setRound] = useState(0);
  const refresh = () => qc.invalidateQueries({ queryKey: commentsKey(entity, id) });

  const send = useMutation({
    mutationFn: () => api.post<RecordComment>('/comments', { entity, id, text, mentions }),
    onSuccess: () => {
      void refresh();
      setText('');
      setMentions([]);
      setRound((r) => r + 1);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (commentId: string) => api.del(`/comments/${commentId}`),
    onSuccess: () => {
      void refresh();
      toast.success('Comentário excluído.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const options = members
    .filter((m) => m.status === 'ACTIVE')
    .map((m) => ({ id: m.userId, label: m.name, sublabel: m.email }));

  return (
    <div className="flex flex-col gap-4">
      {list.isError ? (
        <ErrorCard error={list.error} onRetry={() => list.refetch()} />
      ) : list.isLoading ? (
        <Skeleton count={2} height={56} />
      ) : (list.data ?? []).length === 0 ? (
        <EmptyState
          compact
          illustration="inbox"
          title="Nenhum comentário"
          description="Converse com a equipe aqui. Digite @ para mencionar um colega."
        />
      ) : (
        <>
          {(list.data ?? []).length >= MAX_LIST && (
            <p className="m-0 text-xs text-muted-foreground">
              Mostrando os {MAX_LIST} comentários mais recentes.
            </p>
          )}
          <ul className="flex flex-col gap-3" aria-label="Comentários">
            {(list.data ?? []).map((c) => (
              <li key={c.id} className="flex items-start gap-3 rounded-md border border-border p-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs text-muted-foreground">
                    <strong className="text-foreground">{c.authorName ?? 'Sistema'}</strong> ·{' '}
                    {dateTime(c.createdAt)}
                  </div>
                  <p className="mt-1 text-sm whitespace-pre-wrap">{c.text}</p>
                </div>
                {c.canDelete && !perms.readOnly && (
                  <IconButton
                    label="Excluir comentário"
                    variant="ghost"
                    size="icon-sm"
                    disabled={remove.isPending}
                    onClick={async () => {
                      if (
                        await confirm({
                          title: 'Excluir comentário',
                          message: 'Excluir este comentário? Não é possível desfazer.',
                          confirmLabel: 'Excluir',
                          danger: true,
                        })
                      )
                        remove.mutate(c.id);
                    }}
                  >
                    <Icon name="trash-alt" />
                  </IconButton>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {!perms.readOnly && (
        <MentionInput
          key={round}
          value={text}
          onChange={(value, ids) => {
            setText(value);
            setMentions(ids);
          }}
          options={options}
          ariaLabel="Novo comentário"
          placeholder="Escreva um comentário. Digite @ para mencionar"
          submitting={send.isPending}
          onSubmit={() => {
            if (text.trim() && !send.isPending) send.mutate();
          }}
        />
      )}
    </div>
  );
}
