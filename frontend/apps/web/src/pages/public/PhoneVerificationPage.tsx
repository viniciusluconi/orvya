import { useRef, useState } from 'react';
import { mobilePhoneSchema, type PhoneChallenge } from '@orvya/shared';
import { masks, useToast } from '@orvya/ui';
import { Button } from '@orvya/ui/shadcn/button';
import { Spinner } from '@orvya/ui/shadcn/spinner';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useMe, useRefreshMe, useSignOut } from '@/lib/auth';
import { publicStyles as s, PublicLayout } from '@/layouts/PublicLayout';
import { FormField, PhoneInput } from './formParts';
import { useCodeTimer } from '@/lib/useCodeTimer';
import { CodeInput } from './SignupSteps';

/**
 * Confirmação obrigatória do celular (SMS+ ligado): a área autenticada mostra esta tela no lugar de qualquer outra
 * até o código do SMS ser confirmado. Vale para quem já tinha conta e para quem entrou por convite.
 */
export default function PhoneVerificationGate() {
  const me = useMe();
  const [challenge, setChallenge] = useState<PhoneChallenge | null>(null);
  const [phone, setPhone] = useState(me.user.phone ?? '');
  const signOut = useSignOut();
  const toast = useToast();
  const firstName = me.user.name.split(' ')[0];
  return <PublicLayout below={<Button type="button" variant="link" className="h-auto p-0" onClick={async () => {
    try { await signOut(); window.location.href = '/login'; } catch (error) { toast.error(errorMessage(error)); }
  }}>Sair da conta</Button>}>
    <p className={s.text}>Olá, {firstName}.</p>
    <h1 data-slot="public-title" className={s.title}>{challenge ? 'Confira seu celular' : 'Confirme seu celular'}</h1>
    {challenge
      ? <PhoneCodeStep challenge={challenge} onChallenge={setChallenge} onEditPhone={() => setChallenge(null)} />
      : <PhoneNumberStep phone={phone} onPhone={setPhone} onChallenge={setChallenge} />}
  </PublicLayout>;
}

function PhoneNumberStep({ phone, onPhone, onChallenge }: { phone: string; onPhone: (value: string) => void; onChallenge: (value: PhoneChallenge) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  return <form noValidate className="grid gap-5" onSubmit={async (event) => {
    event.preventDefault();
    if (lock.current) return;
    const parsed = mobilePhoneSchema.safeParse(phone);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Informe um celular válido.'); return; }
    lock.current = true; setBusy(true); setError('');
    try {
      onChallenge(await api.post<PhoneChallenge>('/auth/phone/code', { phone: parsed.data }));
    } catch (e) { setError(e instanceof ApiError && e.fieldErrors.phone ? e.fieldErrors.phone : errorMessage(e)); }
    finally { lock.current = false; setBusy(false); }
  }}>
    <p className={s.text}>Para continuar no Orvya, confirme o número do seu celular. Enviaremos um código de seis dígitos por SMS. O celular também poderá ser usado para recuperar sua senha.</p>
    <FormField id="gate-phone" label="Celular" required error={error || undefined} hint="Com DDD, como (45) 99999-9999.">
      {(control) => <PhoneInput {...control} autoFocus value={phone} disabled={busy} onChange={(value) => { onPhone(value); setError(''); }} />}
    </FormField>
    <Button type="submit" disabled={busy} aria-busy={busy || undefined}>{busy && <Spinner aria-hidden="true" />}Enviar código por SMS</Button>
  </form>;
}

function PhoneCodeStep({ challenge, onChallenge, onEditPhone }: { challenge: PhoneChallenge; onChallenge: (value: PhoneChallenge) => void; onEditPhone: () => void }) {
  const refresh = useRefreshMe();
  const toast = useToast();
  const { wait, expired } = useCodeTimer(challenge.resendAt, challenge.expiresAt);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const lock = useRef(false);
  const run = async (task: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try { await task(); } catch (e) { setError(errorMessage(e)); } finally { lock.current = false; setBusy(false); }
  };
  return <form noValidate className="grid gap-5" onSubmit={(event) => {
    event.preventDefault();
    if (!/^\d{6}$/.test(code)) { setError('Informe o código de seis dígitos.'); return; }
    void run(async () => {
      await api.post('/auth/phone/verify', { code });
      toast.success('Celular confirmado.');
      await refresh();
    });
  }}>
    <p className={s.text}>Enviamos um código de seis dígitos por SMS para <strong>{masks.phone(challenge.phone)}</strong>.</p>
    <CodeInput id="gate-code" hint={expired ? 'O código expirou. Solicite um novo abaixo.' : 'O código é válido por 10 minutos.'} value={code} disabled={busy} onChange={(value) => { setCode(value); setError(''); }} />
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
    <Button type="submit" disabled={busy || expired} aria-busy={busy || undefined}>{busy && <Spinner aria-hidden="true" />}Confirmar celular</Button>
    {wait > 0 && <p className="text-center text-sm text-muted-foreground">Novo envio disponível em {wait}s.</p>}
    <div className="flex flex-wrap justify-center gap-2">
      <Button type="button" variant="ghost" disabled={busy || wait > 0} onClick={() => void run(async () => {
        onChallenge(await api.post<PhoneChallenge>('/auth/phone/code', { phone: challenge.phone }));
        setCode('');
        setNotice('Enviamos um novo código por SMS.');
      })}>Reenviar código</Button>
      <Button type="button" variant="ghost" disabled={busy} onClick={onEditPhone}>Corrigir celular</Button>
    </div>
  </form>;
}
