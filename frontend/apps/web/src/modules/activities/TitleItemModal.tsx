import { useEditorGuard } from '@/lib/useEditorGuard';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  activityTitleItemSchema,
  ACTIVITY_TYPE_LABEL,
  type ActivityTitleItem,
  type ActivityTitleType,
} from '@orvya/shared';
import { Field, FormStack, Modal, TextInput, Textarea, useToast, ModalActions } from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { cacheTitleItem, titleItemsPath } from './title-items';

export function TitleItemModal({
  type,
  item,
  initialName,
  onClose,
  onSaved,
}: {
  type: ActivityTitleType;
  item?: ActivityTitleItem;
  initialName?: string;
  onClose: () => void;
  onSaved?: (item: ActivityTitleItem) => void;
}) {
  const [name, setName] = useState(item?.name ?? initialName ?? '');
  const [defaultDescription, setDefaultDescription] = useState(item?.defaultDescription ?? '');
  const [descriptionError, setDescriptionError] = useState<string>();
  const [error, setError] = useState<string>();
  const toast = useToast();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (value: { name: string; defaultDescription?: string | null }) =>
      item
        ? api.put<ActivityTitleItem>(`${titleItemsPath(type)}/${item.id}`, value)
        : api.post<ActivityTitleItem>(titleItemsPath(type), value),
    onMutate: () => toast.loading(item ? 'Salvando item…' : 'Cadastrando item…'),
    onSuccess: (saved, _v, id) => {
      // Inclui o item imediatamente para que o dropdown possa selecioná-lo ao fechar o cadastro.
      cacheTitleItem(qc, type, saved);
      toast.success(item ? 'Item atualizado.' : 'Item cadastrado.', { id });
      onSaved?.(saved);
      editor.commit();
      onClose();
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError) setError(e.fieldErrors.name);
      if (e instanceof ApiError) setDescriptionError(e.fieldErrors.defaultDescription);
      toast.error(errorMessage(e), { id });
    },
  });
  const editor = useEditorGuard({ name, defaultDescription }, save.isPending);
  const requestClose = () => editor.close(onClose);
  const submit = () => {
    if (save.isPending) return;
    const result = activityTitleItemSchema.safeParse({
      name,
      defaultDescription: defaultDescription || null,
    });
    if (!result.success) {
      setError(result.error.issues.find((issue) => issue.path[0] === 'name')?.message);
      setDescriptionError(
        result.error.issues.find((issue) => issue.path[0] === 'defaultDescription')?.message,
      );
      return;
    }
    setError(undefined);
    setDescriptionError(undefined);
    save.mutate(result.data);
  };
  return (
    <Modal
      dividers={false}
      open
      onClose={requestClose}
      title={`${item ? 'Editar' : 'Cadastrar'} item — ${ACTIVITY_TYPE_LABEL[type]}`}
      footer={
        <ModalActions
          onCancel={requestClose}
          cancelDisabled={save.isPending}
          confirmLabel="Salvar"
          onConfirm={submit}
          loading={save.isPending}
        />
      }
    >
      <FormStack>
        <Field
          label="Título"
          required
          htmlFor="title-item-name"
          error={error}
          hint={item ? 'As atividades já salvas mantêm o título atual.' : undefined}
        >
          <TextInput
            id="title-item-name"
            value={name}
            maxLength={500}
            invalid={!!error}
            disabled={save.isPending}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (!save.isPending) submit();
              }
            }}
          />
        </Field>
        <Field
          label="Observação padrão"
          htmlFor="title-item-description"
          error={descriptionError}
          hint="Preenchida nas novas atividades deste título."
        >
          <Textarea
            id="title-item-description"
            value={defaultDescription}
            rows={5}
            maxLength={10000}
            disabled={save.isPending}
            aria-invalid={!!descriptionError}
            onChange={(e) => setDefaultDescription(e.target.value)}
          />
        </Field>
      </FormStack>
    </Modal>
  );
}
