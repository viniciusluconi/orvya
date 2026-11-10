import { acquisitionStage, trackConversions } from '../../../../../packages/ui/acquisition/browser.mjs';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { email as emailSchema } from '@orvya/shared';
import { Button } from '@orvya/ui/shadcn/button';
import { Input } from '@orvya/ui/shadcn/input';
import { Spinner } from '@orvya/ui/shadcn/spinner';
import { api, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { publicStyles as s, PublicLayout } from '@/layouts/PublicLayout';
import { FormField } from './formParts';

export type SignupChallenge = { token: string; email: string; expiresAt: string; resendAt: string };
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

export function EmailVerificationStep({ pending, onPending }: { pending: SignupChallenge; onPending: (value: SignupChallenge | null) => void }) {
  const navigate = useNavigate();
  const refresh = useRefreshMe();
  const [code, setCode] = useState('');
  const [email, setEmail] = useState(pending.email);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const wait = Math.max(0, Math.ceil((new Date(pending.resendAt).getTime() - now) / 1000));
  const expired = new Date(pending.expiresAt).getTime() <= now;
  const resend = async (correctEmail = false) => {
    if (lock.current) return;
    if (correctEmail && !emailSchema.safeParse(email).success) { setError('Informe um e-mail válido.'); return; }
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try {
      const value = await api.post<SignupChallenge>('/auth/signup/resend', { token: pending.token, ...(correctEmail ? { email } : {}) });
      void acquisitionStage('CODE_RESENT');
      onPending(value); setEmail(value.email); setEditing(false); setCode('');
      setNotice('Enviamos um novo código. Verifique também a caixa de spam.');
    } catch (e) { setError(errorMessage(e)); void acquisitionStage('VERIFY_ERROR'); }
    finally { lock.current = false; setBusy(false); }
  };
  return <PublicLayout below={<Link to="/login">Voltar ao login</Link>}>
    <p className={s.text}>Etapa 2 de 2 · Confirme seu e-mail</p>
    <h1 data-slot="public-title" className={s.title}>Confira seu e-mail</h1>
    <p className={s.text}>Enviamos um código de seis dígitos para <strong className="break-all">{pending.email}</strong>. Confirme para acessar o Orvya.</p>
    <form noValidate className="grid gap-5" onSubmit={async (event) => {
      event.preventDefault();
      if (lock.current) return;
      if (editing) { await resend(true); return; }
      if (!/^\d{6}$/.test(code)) { setError('Informe o código de seis dígitos.'); return; }
      lock.current = true; setBusy(true); setError('');
      try {
        const result = await api.post<{ redirectTo: string; conversions?: { event_name: string; event_id: string }[] }>('/auth/signup/verify', { token: pending.token, code });
        trackConversions(result.conversions);
        saveSignupChallenge(null);
        await refresh();
        navigate(result.redirectTo, { replace: true });
      } catch (e) { setError(errorMessage(e)); void acquisitionStage('VERIFY_ERROR'); }
      finally { lock.current = false; setBusy(false); }
    }}>
      {editing ? <FormField id="signup-email" label="E-mail correto" required>
        {(control) => <Input {...control} type="email" autoComplete="email" value={email} disabled={busy} onChange={(event) => setEmail(event.target.value)} />}
      </FormField> : <FormField id="signup-code" label="Código de confirmação" required hint={expired ? 'O código expirou. Solicite um novo abaixo.' : 'O código é válido por 15 minutos.'}>
        {(control) => <Input {...control} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} disabled={busy} className="text-center text-xl tracking-widest" onChange={(event) => { setCode(event.target.value.replace(/\D/g, '')); setError(''); }} />}
      </FormField>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      <Button type="submit" disabled={busy || (editing ? wait > 0 : expired)} aria-busy={busy}>{busy && <Spinner />}{editing ? 'Salvar e reenviar código' : 'Confirmar e acessar'}</Button>
      {wait > 0 && <p className="text-center text-sm text-muted-foreground">Novo envio disponível em {wait}s.</p>}
      <div className="flex flex-wrap justify-center gap-2">
        <Button type="button" variant="ghost" disabled={busy || wait > 0} onClick={() => void resend()}>Reenviar código</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => { setEditing(!editing); setError(''); }}>{editing ? 'Voltar ao código' : 'Corrigir e-mail'}</Button>
      </div>
      <Button type="button" variant="link" disabled={busy} onClick={() => onPending(null)}>Preencher cadastro novamente</Button>
    </form>
  </PublicLayout>;
}
