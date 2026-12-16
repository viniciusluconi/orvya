import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Checkbox, Field, FormStack, Modal, ModalActions, Segmented, useToast } from '@orvya/ui';
import { runIdBatches } from '@/lib/bulkSelection';
import { usePerms } from '@/lib/auth';
import { api, errorMessage } from '@/lib/api';
import { invalidateTagged, useTags, type TagEntity } from './api';
import { TagDot } from './TagChips';

const NOUN: Record<TagEntity, [string, string]> = {
  CONTACT: ['contato', 'contatos'],
  MATTER: ['processo', 'processos'],
  CONSULTATION: ['atendimento', 'atendimentos'],
};
export type TagMode = 'ADD' | 'REMOVE';
export interface TagChoice {
  tagIds: string[];
  mode: TagMode;
}
type ApplyResult = { updated: string[]; failed: { id: string; message: string }[] };

const countOf = (entity: TagEntity, n: number) => `${n} ${n === 1 ? NOUN[entity][0] : NOUN[entity][1]}`;

/** Escolha das etiquetas e da ação (acrescentar ou tirar), sem gravar: quem chama aplica. */
export function TagChoiceModal({
  entity,
  count,
  loading,
  onConfirm,
  onClose,
}: {
  entity: TagEntity;
  count: number;
  loading?: boolean;
  onConfirm: (choice: TagChoice) => void;
  onClose: () => void;
}) {
  const perms = usePerms();
  const tags = useTags();
  const [selected, setSelected] = useState<string[]>([]);
  const [mode, setMode] = useState<TagMode>('ADD');
  return (
    <Modal
      open
      size="narrow"
      onClose={onClose}
      title={`Etiquetar ${countOf(entity, count)}`}
      footer={
        <ModalActions
          onCancel={onClose}
          cancelDisabled={loading}
          confirmLabel={mode === 'ADD' ? 'Etiquetar' : 'Tirar etiquetas'}
          disabled={!selected.length}
          onConfirm={() => onConfirm({ tagIds: selected, mode })}
          loading={loading}
        />
      }
    >
      <FormStack>
        <Segmented<TagMode>
          ariaLabel="Ação"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'ADD', label: 'Acrescentar' },
            { value: 'REMOVE', label: 'Tirar' },
          ]}
        />
        <Field label="Etiquetas" hint={mode === 'ADD' ? 'As etiquetas atuais continuam.' : undefined}>
          {tags.isLoading ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : !tags.data?.length ? (
            <p className="text-sm text-muted-foreground">
              Nenhuma etiqueta cadastrada.
              {perms.can('admin.access') && (
                <>
                  {' '}
                  <Link to="/app/config/tags" className="text-primary-text hover:text-primary-text-hover">
                    Cadastrar etiquetas
                  </Link>
                </>
              )}
            </p>
          ) : (
            <div role="group" aria-label="Etiquetas" className="flex max-h-72 flex-col gap-2 overflow-y-auto">
              {tags.data.map((tag) => (
                <Checkbox
                  key={tag.id}
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      <TagDot color={tag.color} />
                      {tag.name}
                    </span>
                  }
                  checked={selected.includes(tag.id)}
                  disabled={loading}
                  onCheckedChange={(checked) =>
                    setSelected((prev) =>
                      checked === true ? [...prev, tag.id] : prev.filter((tagId) => tagId !== tag.id),
                    )
                  }
                />
              ))}
            </div>
          )}
        </Field>
      </FormStack>
    </Modal>
  );
}

/**
 * "Etiquetar" no BulkBar das listas de Contatos e Processos: aplica a escolha nos selecionados, em lotes de 500. Os que
 * falharem (sem acesso, limite de etiquetas) voltam em `onDone` para continuarem selecionados.
 */
export function BulkTagModal({
  entity,
  ids,
  onClose,
  onDone,
}: {
  entity: TagEntity;
  ids: string[];
  onClose: () => void;
  onDone: (failedIds: string[]) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [one, many] = NOUN[entity];
  const apply = useMutation({
    mutationFn: async ({ tagIds, mode }: TagChoice) => {
      const result = await runIdBatches(ids, 500, (batch) =>
        api.post<ApplyResult>('/tags/apply', { entity, ids: batch, tagIds, mode }),
      );
      return {
        updated: result.results.flatMap((item) => item.updated),
        failed: [
          ...result.failed.map((id) => ({ id, message: 'Não foi possível etiquetar.' })),
          ...result.results.flatMap((item) => item.failed),
        ],
      };
    },
    onMutate: ({ mode }) => toast.loading(mode === 'ADD' ? 'Etiquetando…' : 'Tirando etiquetas…'),
    onSuccess: (result, _v, id) => {
      invalidateTagged(qc, entity);
      const ok = result.updated.length;
      const failed = result.failed.length;
      if (!failed)
        toast.success(`${countOf(entity, ok)} ${ok === 1 ? 'atualizado' : 'atualizados'}.`, { id });
      else if (ok)
        toast.warning(`${ok} de ${ids.length} ${many} atualizados. ${failed} não.`, {
          id,
          description: result.failed[0]?.message,
        });
      else toast.error(`Nenhum ${one} foi atualizado.`, { id, description: result.failed[0]?.message });
      onDone(result.failed.map((item) => item.id));
      onClose();
    },
    onError: (error, _v, id) => toast.error(errorMessage(error), { id }),
  });
  return (
    <TagChoiceModal
      entity={entity}
      count={ids.length}
      loading={apply.isPending}
      onClose={onClose}
      onConfirm={(choice) => apply.mutate(choice)}
    />
  );
}
