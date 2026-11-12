import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { email as emailSchema, mobilePhoneSchema } from '@orvya/shared';
import { masks } from '@orvya/ui';
import { Button } from '@orvya/ui/shadcn/button';
import { Input } from '@orvya/ui/shadcn/input';
import { Spinner } from '@orvya/ui/shadcn/spinner';
import { api, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { useCodeTimer } from '@/lib/useCodeTimer';
import { publicStyles as s, PublicLayout } from '@/layouts/PublicLayout';
import { FormField, PhoneInput } from './formParts';

/** Desafio do cadastro: com o SMS+ ligado o código vai por SMS para o celular (`channel` SMS); senão, por e-mail. */
export type SignupChallenge = { token: string; email: string; phone?: string | null; channel?: 'EMAIL' | 'SMS'; expiresAt: string; resendAt: string };
const STORAGE_KEY = 'orvya.signup.verification';
export function readSignupChallenge(): SignupChallenge | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
    return typeof value?.token === 'string' && typeof value.email === 'string' && typeof value.expiresAt === 'string' && typeof value.resendAt === 'string' ? value : null;
  } catch { return null; }
}
export function saveSignupChallenge(value: SignupChallenge | null) {
  try { if (value) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value)); else sessionStorage.removeItem(STORAGE_KEY); } catch { /* A confirmação também funciona sem armazenamento local. */ }
}

/** Campo do código de seis dígitos (preenchimento automático do SMS no celular). */
export function CodeInput({ id = 'signup-code', label = 'Código de confirmação', hint, value, onChange, disabled }: { id?: string; label?: string; hint: string; value: string; onChange: (value: string) => void; disabled?: boolean }) {
  return <FormField id={id} label={label} required hint={hint}>
    {(control) => <Input {...control} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={value} disabled={disabled} className="text-center text-xl tracking-widest" onChange={(event) => onChange(event.target.value.replace(/\D/g, ''))} />}
  </FormField>;
}

export function SignupVerificationStep({ pending, onPending }: { pending: SignupChallenge; onPending: (value: SignupChallenge | null) => void }) {
  const navigate = useNavigate();
  const refresh = useRefreshMe();
  const sms = pending.channel === 'SMS';
  const [code, setCode] = useState('');
  const [email, setEmail] = useState(pending.email);
  const [phone, setPhone] = useState(pending.phone ?? '');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const { wait, expired } = useCodeTimer(pending.resendAt, pending.expiresAt);
  const resend = async (correct = false) => {
    if (lock.current) return;
    let correction: { email: string } | { phone: string } | null = null;
    if (correct && sms) {
      const parsed = mobilePhoneSchema.safeParse(phone);
      if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Informe um celular válido.'); return; }
      correction = { phone: parsed.data };
    } else if (correct) {
      if (!emailSchema.safeParse(email).success) { setError('Informe um e-mail válido.'); return; }
      correction = { email };
    }
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try {
      const value = await api.post<SignupChallenge>('/auth/signup/resend', { token: pending.token, ...(correction ?? {}) });
      onPending(value); setEmail(value.email); setPhone(value.phone ?? ''); setEditing(false); setCode('');
      setNotice(value.channel === 'SMS' ? 'Enviamos um novo código por SMS.' : 'Enviamos um novo código. Verifique também a caixa de spam.');
    } catch (e) { setError(errorMessage(e)); }
    finally { lock.current = false; setBusy(false); }
  };
  const destination = sms ? masks.phone(pending.phone ?? '') : pending.email;
  return <PublicLayout below={<Link to="/login">Voltar ao login</Link>}>
    <p className={s.text}>Etapa 2 de 2 · {sms ? 'Confirme seu celular' : 'Confirme seu e-mail'}</p>
    <h1 data-slot="public-title" className={s.title}>{sms ? 'Confira seu celular' : 'Confira seu e-mail'}</h1>
    <p className={s.text}>Enviamos um código de seis dígitos {sms ? 'por SMS ' : ''}para <strong className="break-all">{destination}</strong>. Confirme para acessar o Orvya.</p>
    <form noValidate className="grid gap-5" onSubmit={async (event) => {
      event.preventDefault();
      if (lock.current) return;
      if (editing) { await resend(true); return; }
      if (!/^\d{6}$/.test(code)) { setError('Informe o código de seis dígitos.'); return; }
      lock.current = true; setBusy(true); setError('');
      try {
        const result = await api.post<{ redirectTo: string }>('/auth/signup/verify', { token: pending.token, code });
        saveSignupChallenge(null);
        await refresh();
        navigate(result.redirectTo, { replace: true });
      } catch (e) { setError(errorMessage(e)); }
      finally { lock.current = false; setBusy(false); }
    }}>
      {editing ? (sms
        ? <FormField id="signup-phone" label="Celular correto" required>{(control) => <PhoneInput {...control} value={phone} disabled={busy} onChange={setPhone} />}</FormField>
        : <FormField id="signup-email" label="E-mail correto" required>
          {(control) => <Input {...control} type="email" autoComplete="email" value={email} disabled={busy} onChange={(event) => setEmail(event.target.value)} />}
        </FormField>)
        : <CodeInput hint={expired ? 'O código expirou. Solicite um novo abaixo.' : 'O código é válido por 15 minutos.'} value={code} disabled={busy} onChange={(value) => { setCode(value); setError(''); }} />}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      <Button type="submit" disabled={busy || (editing ? wait > 0 : expired)} aria-busy={busy}>{busy && <Spinner />}{editing ? 'Salvar e reenviar código' : 'Confirmar e acessar'}</Button>
      {wait > 0 && <p className="text-center text-sm text-muted-foreground">Novo envio disponível em {wait}s.</p>}
      <div className="flex flex-wrap justify-center gap-2">
        <Button type="button" variant="ghost" disabled={busy || wait > 0} onClick={() => void resend()}>Reenviar código</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => { setEditing(!editing); setError(''); }}>{editing ? 'Voltar ao código' : sms ? 'Corrigir celular' : 'Corrigir e-mail'}</Button>
      </div>
      <Button type="button" variant="link" disabled={busy} onClick={() => onPending(null)}>Preencher cadastro novamente</Button>
    </form>
  </PublicLayout>;
}
