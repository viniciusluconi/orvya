import { useId, useRef, useState } from 'react';
import { mobilePhoneSchema } from '@orvya/shared';
import { Field, MaskedInput, Modal, masks, useToast, ModalActions } from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useMe, useRefreshMe } from '@/lib/auth';

/** Erro do celular no campo: o da validação da API ou a mensagem geral. */
const phoneError = (e: unknown) =>
  (e instanceof ApiError && e.code === 'VALIDATION_ERROR' && e.fieldErrors.phone) || errorMessage(e);

/** Informar ou trocar o celular da conta (`PUT /auth/phone`), sem código: a confirmação por SMS foi removida. */
export function PhoneModal({ onClose }: { onClose: () => void }) {
  const me = useMe();
  const toast = useToast();
  const refresh = useRefreshMe();
  const current = me.user.phone ?? '';
  const [phone, setPhone] = useState(current);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const formId = useId();
  return (
    <Modal
      open
      onClose={onClose}
      title={current ? 'Alterar celular' : 'Informar celular'}
      footer={<ModalActions onCancel={onClose} confirmLabel="Salvar celular" form={formId} loading={busy} />}
    >
      <form
        id={formId}
        noValidate
        className="stack-sm"
        onSubmit={async (event) => {
          event.preventDefault();
          if (lock.current) return;
          const parsed = mobilePhoneSchema.safeParse(phone);
          if (!parsed.success) {
            setError(parsed.error.issues[0]?.message ?? 'Informe um celular válido.');
            return;
          }
          lock.current = true;
          setBusy(true);
          setError('');
          try {
            await api.put('/auth/phone', { phone: parsed.data });
            await refresh();
            toast.success('Celular salvo.');
            onClose();
          } catch (e) {
            setError(phoneError(e));
          } finally {
            lock.current = false;
            setBusy(false);
          }
        }}
      >
        {current && (
          <p className="text-sm">
            Celular atual: <strong>{masks.phone(current)}</strong>
          </p>
        )}
        <Field
          label={current ? 'Novo celular' : 'Celular'}
          required
          htmlFor="phone-new"
          error={error}
          hint="Com DDD."
        >
          <MaskedInput
            id="phone-new"
            mask="phone"
            inputMode="tel"
            autoComplete="tel-national"
            autoFocus
            value={phone}
            invalid={!!error}
            onChange={(value) => {
              setPhone(value);
              setError('');
            }}
          />
        </Field>
      </form>
    </Modal>
  );
}
