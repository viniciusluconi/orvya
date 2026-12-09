import { useId } from 'react';
import { PasswordInput, ModalActions } from '@orvya/ui';
import { useDraftGuard } from '@orvya/ui';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import type { z } from 'zod';
import { Field, Modal, useToast } from '@orvya/ui';
import { changePasswordSchema } from '@orvya/shared';
import { api } from '@/lib/api';
import { applyApiErrors, onInvalid } from '@/lib/forms';

type FV = z.infer<typeof changePasswordSchema>;

/** Alterar senha atual (PUT /auth/password) — as demais sessões são encerradas pela API. */
export function PasswordModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const { register, handleSubmit, setError, formState } = useForm<FV>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirm: '' },
  });
  const m = useMutation({
    mutationFn: (v: FV) => api.put('/auth/password', v),
    onMutate: () => toast.loading('Alterando senha…'),
    onSuccess: (_r, _v, id) => {
      toast.success(
        'Senha alterada. As outras sessões foram encerradas e o link da agenda mudou: atualize a assinatura nos seus calendários.',
        { id },
      );
      draft.commit();
      onClose();
    },
    onError: (e, _v, id) => applyApiErrors(e, setError, toast, id),
  });
  const draft = useDraftGuard(formState.isDirty, m.isPending);
  const requestClose = () => draft.close(onClose);
  const e = formState.errors;
  const formId = useId();
  return (
    <Modal
      open
      onClose={requestClose}
      title="Alterar senha atual"
      footer={
        <ModalActions onCancel={requestClose} confirmLabel="Salvar" form={formId} loading={m.isPending} />
      }
    >
      <form id={formId} className="stack-sm" onSubmit={handleSubmit((v) => m.mutate(v), onInvalid(toast))}>
        <Field label="Senha atual" required htmlFor="pw-cur" error={e.currentPassword?.message}>
          <PasswordInput
            id="pw-cur"
            autoComplete="current-password"
            {...register('currentPassword')}
            invalid={!!e.currentPassword}
          />
        </Field>
        <Field
          label="Nova senha"
          required
          htmlFor="pw-new"
          error={e.newPassword?.message}
          hint="Mínimo de 6 caracteres."
        >
          <PasswordInput
            id="pw-new"
            autoComplete="new-password"
            {...register('newPassword')}
            invalid={!!e.newPassword}
          />
        </Field>
        <Field label="Confirmação da nova senha" required htmlFor="pw-conf" error={e.confirm?.message}>
          <PasswordInput
            id="pw-conf"
            autoComplete="new-password"
            {...register('confirm')}
            invalid={!!e.confirm}
          />
        </Field>
      </form>
    </Modal>
  );
}
