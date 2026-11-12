import { useId, useRef, useState } from 'react';
import { mobilePhoneSchema, type PhoneChallenge } from '@orvya/shared';
import { Button, Field, MaskedInput, Modal, PasswordInput, TextInput, masks, useToast } from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useMe, useRefreshMe } from '@/lib/auth';
import { useCodeTimer } from '@/lib/useCodeTimer';

type Errors = Partial<Record<'phone' | 'password' | 'code', string>>;

/** Erros do envio/confirmação nos campos; os demais (limite, SMS indisponível) também ficam no campo da etapa. */
const toErrors = (e: unknown, fallback: keyof Errors): Errors =>
  e instanceof ApiError && e.code === 'VALIDATION_ERROR' && Object.keys(e.fieldErrors).length ? (e.fieldErrors as Errors) : { [fallback]: errorMessage(e) };

/**
 * Confirmar ou trocar o celular da conta (POST /auth/phone/code → /auth/phone/verify). O celular recebe os códigos
 * por SMS, inclusive os de recuperação de senha: trocar um celular já confirmado pede a senha atual.
 */
export function PhoneModal({ onClose }: { onClose: () => void }) {
  const me = useMe();
  const verified = !!(me.user.phone && me.user.phoneVerifiedAt);
  const needsPassword = verified && !!me.user.hasPassword;
  const [challenge, setChallenge] = useState<PhoneChallenge | null>(null);
  const [phone, setPhone] = useState(verified ? '' : (me.user.phone ?? ''));
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const formId = useId();
  const send = async (target: string) => {
    if (lock.current) return null;
    lock.current = true; setBusy(true); setErrors({});
    try {
      const next = await api.post<PhoneChallenge>('/auth/phone/code', { phone: target, ...(needsPassword ? { password } : {}) });
      setChallenge(next);
      return next;
    } catch (e) { setErrors(toErrors(e, challenge ? 'code' : 'phone')); return null; }
    finally { lock.current = false; setBusy(false); }
  };
  const title = verified ? 'Alterar celular' : 'Confirmar celular';
  if (challenge) return <PhoneCodeModal title={title} challenge={challenge} busy={busy} errors={errors} setErrors={setErrors} onResend={() => send(challenge.phone)} onBack={() => { setChallenge(null); setErrors({}); }} onClose={onClose} />;
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancelar</Button>
        <Button type="submit" form={formId} loading={busy}>Enviar código por SMS</Button>
      </>}
    >
      <form id={formId} noValidate className="stack-sm" onSubmit={(event) => {
        event.preventDefault();
        const parsed = mobilePhoneSchema.safeParse(phone);
        const next: Errors = {};
        if (!parsed.success) next.phone = parsed.error.issues[0]?.message ?? 'Informe um celular válido.';
        if (needsPassword && !password) next.password = 'Informe sua senha atual.';
        if (Object.keys(next).length || !parsed.success) { setErrors(next); return; }
        void send(parsed.data);
      }}>
        <p className="text-sm text-muted-foreground">Enviaremos um código de seis dígitos por SMS para confirmar o número. É nele que você recebe os códigos de acesso e de recuperação de senha.</p>
        {verified && <p className="text-sm">Celular atual: <strong>{masks.phone(me.user.phone ?? '')}</strong></p>}
        <Field label={verified ? 'Novo celular' : 'Celular'} required htmlFor="phone-new" error={errors.phone} hint="Com DDD, como (45) 99999-9999.">
          <MaskedInput id="phone-new" mask="phone" inputMode="tel" autoComplete="tel-national" autoFocus value={phone} invalid={!!errors.phone} onChange={(value) => { setPhone(value); setErrors((prev) => ({ ...prev, phone: undefined })); }} />
        </Field>
        {needsPassword && (
          <Field label="Senha atual" required htmlFor="phone-password" error={errors.password}>
            <PasswordInput id="phone-password" autoComplete="current-password" value={password} invalid={!!errors.password} onChange={(event) => { setPassword(event.target.value); setErrors((prev) => ({ ...prev, password: undefined })); }} />
          </Field>
        )}
      </form>
    </Modal>
  );
}

function PhoneCodeModal({ title, challenge, busy, errors, setErrors, onResend, onBack, onClose }: {
  title: string; challenge: PhoneChallenge; busy: boolean; errors: Errors; setErrors: (value: Errors) => void;
  onResend: () => Promise<PhoneChallenge | null>; onBack: () => void; onClose: () => void;
}) {
  const toast = useToast();
  const refresh = useRefreshMe();
  const { wait, expired } = useCodeTimer(challenge.resendAt, challenge.expiresAt);
  const [code, setCode] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState('');
  const formId = useId();
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={<>
        <Button variant="outline" disabled={confirming} onClick={onBack}>Corrigir celular</Button>
        <Button type="submit" form={formId} loading={confirming} disabled={busy || expired}>Confirmar celular</Button>
      </>}
    >
      <form id={formId} noValidate className="stack-sm" onSubmit={async (event) => {
        event.preventDefault();
        if (confirming) return;
        if (!/^\d{6}$/.test(code)) { setErrors({ code: 'Informe o código de seis dígitos.' }); return; }
        setConfirming(true); setErrors({});
        try {
          await api.post('/auth/phone/verify', { code });
          await refresh();
          toast.success('Celular confirmado.');
          onClose();
        } catch (e) { setErrors(toErrors(e, 'code')); }
        finally { setConfirming(false); }
      }}>
        <p className="text-sm">Enviamos um código de seis dígitos por SMS para <strong>{masks.phone(challenge.phone)}</strong>.</p>
        <Field label="Código" required htmlFor="phone-code" error={errors.code} hint={expired ? 'O código expirou. Peça um novo.' : 'O código é válido por 10 minutos.'}>
          <TextInput id="phone-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus value={code} invalid={!!errors.code} onChange={(event) => { setCode(event.target.value.replace(/\D/g, '')); setErrors({}); }} />
        </Field>
        {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
        <div>
          <Button variant="link" disabled={busy || confirming || wait > 0} onClick={async () => {
            setNotice('');
            if (await onResend()) { setCode(''); setNotice('Enviamos um novo código por SMS.'); }
          }}>{wait > 0 ? `Reenviar código em ${wait}s` : 'Reenviar código'}</Button>
        </div>
      </form>
    </Modal>
  );
}
