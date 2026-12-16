import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Field, FormStack, Modal, ModalActions, RadioGroup, TextInput, useToast } from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { TAG_COLORS, tagsKey, type Tag, type TagColor } from './api';
import { TagDot } from './TagChips';

/** Cadastro e edição de uma etiqueta: nome curto e cor da paleta. */
export function TagModal({ tag, onClose }: { tag?: Tag; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [name, setName] = useState(tag?.name ?? '');
  const [color, setColor] = useState<TagColor>(tag?.color ?? 'blue');
  const [error, setError] = useState<string>();
  const save = useMutation({
    mutationFn: () =>
      tag ? api.put<Tag>(`/tags/${tag.id}`, { name, color }) : api.post<Tag>('/tags', { name, color }),
    onMutate: () => toast.loading(tag ? 'Salvando etiqueta…' : 'Cadastrando etiqueta…'),
    onSuccess: (_saved, _v, id) => {
      void qc.invalidateQueries({ queryKey: tagsKey });
      // Listas e fichas mostram o nome e a cor da etiqueta.
      for (const key of ['contacts', 'matters', 'consultations'])
        void qc.invalidateQueries({ queryKey: [key] });
      toast.success(tag ? 'Etiqueta atualizada.' : 'Etiqueta cadastrada.', { id });
      onClose();
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError) setError(e.fieldErrors.name);
      toast.error(errorMessage(e), { id });
    },
  });
  const submit = () => {
    if (save.isPending) return;
    if (!name.trim()) {
      setError('Obrigatório');
      return;
    }
    setError(undefined);
    save.mutate();
  };
  return (
    <Modal
      open
      size="narrow"
      dividers={false}
      onClose={onClose}
      title={tag ? 'Editar etiqueta' : 'Nova etiqueta'}
      footer={
        <ModalActions
          onCancel={onClose}
          cancelDisabled={save.isPending}
          confirmLabel="Salvar"
          onConfirm={submit}
          loading={save.isPending}
        />
      }
    >
      <FormStack>
        <Field
          label="Nome"
          required
          htmlFor="tag-name"
          error={error}
          hint="Ex.: VIP, Indicação, Inadimplente."
        >
          <TextInput
            id="tag-name"
            value={name}
            maxLength={40}
            invalid={!!error}
            disabled={save.isPending}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submit();
              }
            }}
          />
        </Field>
        <Field label="Cor">
          <RadioGroup<TagColor>
            ariaLabel="Cor"
            value={color}
            onChange={setColor}
            disabled={save.isPending}
            options={TAG_COLORS.map((option) => ({
              value: option.value,
              label: option.label,
              // Na altura da linha do texto, para a bolinha ficar centrada no nome da cor.
              icon: (
                <span className="inline-flex h-[1lh] items-center">
                  <TagDot color={option.value} />
                </span>
              ),
            }))}
          />
        </Field>
      </FormStack>
    </Modal>
  );
}
