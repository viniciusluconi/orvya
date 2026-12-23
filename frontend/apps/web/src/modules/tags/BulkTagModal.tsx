import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Checkbox, Field, Modal, ModalActions, useToast } from '@orvya/ui';
import { runIdBatches } from '@/lib/bulkSelection';
import { usePerms } from '@/lib/auth';
import { api, errorMessage } from '@/lib/api';
import { invalidateTagged, useTags, type TagEntity, type TagRef } from './api';
import { TagDot } from './TagChips';

const NOUN: Record<TagEntity, [string, string]> = {
  CONTACT: ['contato', 'contatos'],
  MATTER: ['processo', 'processos'],
  CONSULTATION: ['atendimento', 'atendimentos'],
};
/** O que muda: etiquetas a acrescentar e a tirar; as outras ficam como estão. */
export interface TagChoice {
  add: string[];
  remove: string[];
}
type ApplyResult = { updated: string[]; failed: { id: string; message: string }[] };

const countOf = (entity: TagEntity, n: number) => `${n} ${n === 1 ? NOUN[entity][0] : NOUN[entity][1]}`;

/** Grava a escolha: primeiro tira e depois acrescenta, para o limite de etiquetas por registro contar só as que ficam. */
export async function applyTagChoice(entity: TagEntity, ids: string[], { add, remove }: TagChoice) {
  const updated = new Set(ids);
  const failed = new Map<string, string>();
  for (const [mode, tagIds] of [
    ['REMOVE', remove],
    ['ADD', add],
  ] as const) {
    if (!tagIds.length) continue;
    const result = await runIdBatches(ids, 500, (batch) =>
      api.post<ApplyResult>('/tags/apply', { entity, ids: batch, tagIds, mode }),
    );
    result.failed.forEach((id) => failed.set(id, 'Não foi possível etiquetar.'));
    result.results.forEach((item) => item.failed.forEach(({ id, message }) => failed.set(id, message)));
  }
  failed.forEach((_message, id) => updated.delete(id));
  return { updated: [...updated], failed: [...failed].map(([id, message]) => ({ id, message })) };
}

/** Situação de uma etiqueta nos registros: em todos, em nenhum ou só em parte (ou sem como saber). */
type TagState = 'all' | 'none' | 'some';

/**
 * Etiquetas dos registros numa lista só de caixas (23/12/2026, pedido do dono; antes, "Acrescentar" e "Tirar" separados):
 * as que eles já têm vêm marcadas; marcar acrescenta e desmarcar tira. Com vários registros, o traço indica a etiqueta que
 * só parte deles tem, e ela só muda se for clicada. Sem gravar: quem chama aplica.
 */
export function TagChoiceModal({
  entity,
  records,
  loading,
  onConfirm,
  onClose,
}: {
  entity: TagEntity;
  /** Etiquetas atuais de cada registro; `undefined` quando a tela não as tem carregadas. */
  records: (string[] | undefined)[];
  loading?: boolean;
  onConfirm: (choice: TagChoice) => void;
  onClose: () => void;
}) {
  const perms = usePerms();
  const tags = useTags();
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const initial = (tagId: string): TagState => {
    const withTag = records.filter((current) => current?.includes(tagId)).length;
    if (withTag === records.length) return 'all';
    return withTag || records.some((current) => !current) ? 'some' : 'none';
  };
  const list = tags.data ?? [];
  const pick = (on: boolean, already: TagState) =>
    list.filter((tag) => changed[tag.id] === on && initial(tag.id) !== already).map((tag) => tag.id);
  const choice: TagChoice = { add: pick(true, 'all'), remove: pick(false, 'none') };
  const partial = list.some((tag) => changed[tag.id] === undefined && initial(tag.id) === 'some');
  return (
    <Modal
      open
      size="narrow"
      onClose={onClose}
      title={`Etiquetar ${countOf(entity, records.length)}`}
      footer={
        <ModalActions
          onCancel={onClose}
          cancelDisabled={loading}
          confirmLabel="Salvar"
          disabled={!choice.add.length && !choice.remove.length}
          onConfirm={() => onConfirm(choice)}
          loading={loading}
        />
      }
    >
      <Field
        label="Etiquetas"
        hint={
          partial
            ? 'O traço indica etiquetas que só parte dos itens tem; sem clicar, elas não mudam.'
            : undefined
        }
      >
        {tags.isLoading ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : !list.length ? (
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
            {list.map((tag) => {
              const state = initial(tag.id);
              return (
                <Checkbox
                  key={tag.id}
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      <TagDot color={tag.color} />
                      {tag.name}
                    </span>
                  }
                  checked={changed[tag.id] ?? state === 'all'}
                  indeterminate={changed[tag.id] === undefined && state === 'some'}
                  disabled={loading}
                  onCheckedChange={(checked) =>
                    setChanged((current) => ({ ...current, [tag.id]: checked === true }))
                  }
                />
              );
            })}
          </div>
        )}
      </Field>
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
  tagsOf,
  onClose,
  onDone,
}: {
  entity: TagEntity;
  ids: string[];
  /** Etiquetas atuais do registro, quando a lista as tem carregadas. */
  tagsOf: (id: string) => TagRef[] | undefined;
  onClose: () => void;
  onDone: (failedIds: string[]) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [one, many] = NOUN[entity];
  const apply = useMutation({
    mutationFn: (choice: TagChoice) => applyTagChoice(entity, ids, choice),
    onMutate: () => toast.loading('Atualizando etiquetas…'),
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
      records={ids.map((id) => tagsOf(id)?.map((tag) => tag.id))}
      loading={apply.isPending}
      onClose={onClose}
      onConfirm={(choice) => apply.mutate(choice)}
    />
  );
}
