import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, COLUMN_WIDTH, EmptyState, Icon, IconButton, Table, useConfirm, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { useTags, tagsKey, type Tag } from '../tags/api';
import { TagChip } from '../tags/TagChips';
import { TagModal } from '../tags/TagModal';

const usage = (tag: Tag) => {
  const parts = [
    [tag.usage.CONTACT, 'contato', 'contatos'],
    [tag.usage.MATTER, 'processo', 'processos'],
    [tag.usage.CONSULTATION, 'atendimento', 'atendimentos'],
  ] as const;
  const used = parts.filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
  return used.length ? used.join(' · ') : 'Sem uso';
};

/** Configurações › Etiquetas: nome e cor das etiquetas que organizam contatos, processos e atendimentos. */
export default function TagsTab() {
  const tags = useTags();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [modal, setModal] = useState<Tag | 'new' | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/tags/${id}`),
    onMutate: () => toast.loading('Excluindo etiqueta…'),
    onSuccess: (_r, _v, id) => {
      void qc.invalidateQueries({ queryKey: tagsKey });
      for (const key of ['contacts', 'matters', 'consultations'])
        void qc.invalidateQueries({ queryKey: [key] });
      toast.success('Etiqueta excluída.', { id });
    },
    onError: (error, _v, id) => toast.error(errorMessage(error), { id }),
  });
  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <p className="text-sm text-muted-foreground">
          Organize contatos, processos e atendimentos. Aplique na ficha ou em lote, pela lista.
        </p>
        <Button icon={<Icon name="plus" />} onClick={() => setModal('new')}>
          Nova etiqueta
        </Button>
      </div>
      {tags.isError ? (
        <ErrorCard error={tags.error} onRetry={() => tags.refetch()} />
      ) : (
        <Table<Tag>
          caption="Etiquetas do escritório"
          rows={tags.data ?? []}
          loading={tags.isLoading}
          rowKey={(tag) => tag.id}
          onRowClick={setModal}
          columns={[
            {
              key: 'name',
              header: 'Etiqueta',
              width: COLUMN_WIDTH.primary,
              render: (tag) => <TagChip tag={tag} />,
            },
            {
              key: 'usage',
              header: 'Uso',
              render: (tag) => <span className="text-muted-foreground">{usage(tag)}</span>,
            },
          ]}
          actions={(tag) => (
            <>
              <IconButton
                label={`Editar ${tag.name}`}
                variant="ghost"
                size="icon-sm"
                onClick={() => setModal(tag)}
              >
                <Icon name="edit" />
              </IconButton>
              <IconButton
                label={`Excluir ${tag.name}`}
                variant="ghost"
                size="icon-sm"
                disabled={remove.isPending}
                onClick={async () => {
                  if (
                    await confirm({
                      title: 'Excluir etiqueta',
                      message: `Excluir “${tag.name}”? Ela sai de todos os contatos, processos e atendimentos.`,
                      confirmLabel: 'Excluir',
                      danger: true,
                    })
                  )
                    remove.mutate(tag.id);
                }}
              >
                <Icon name="trash-alt" />
              </IconButton>
            </>
          )}
          empty={
            <EmptyState
              compact
              illustration="settings"
              title="Nenhuma etiqueta cadastrada"
              description="Crie etiquetas como VIP ou Indicação para filtrar as listas."
            />
          }
        />
      )}
      {modal && <TagModal tag={modal === 'new' ? undefined : modal} onClose={() => setModal(null)} />}
    </>
  );
}
