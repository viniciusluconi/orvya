import { useEffect, useState, type FormEvent } from 'react';
import { planIntentTarget } from '@/lib/planIntent';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, TriangleAlertIcon } from '@orvya/ui/icons';
import { loginSchema, loginCodeRequestSchema, loginCodeVerifySchema, loginLinkVerifySchema, type LoginCodeChallenge } from '@orvya/shared';
import { Button, PasswordInput, useToast } from '@orvya/ui';
import { Alert, AlertDescription } from '@orvya/ui/shadcn/alert';
import { Badge } from '@orvya/ui/shadcn/badge';
import { Checkbox } from '@orvya/ui/shadcn/checkbox';
import { Field, FieldError, FieldGroup, FieldLabel, FieldSeparator } from '@orvya/ui/shadcn/field';
import { Input } from '@orvya/ui/shadcn/input';
import { api, ApiError } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { publicStyles as s, PublicLayout } from '@/layouts/PublicLayout';
import { GoogleErrorBanner } from '@/components/GoogleSignIn';
import { GoogleIdentityButton } from '@/components/GoogleIdentityButton';

/** Mesmo contrato de destino interno de google-auth.service.ts; as rotas verificam o acesso. */
function loginTarget(next: string | null, fallback: string) {
  if (!next || next.length > 512 || !/^\/(app|portal|superadmin)(?:[/?#]|$)/.test(next)
    || /[\\\s\x00-\x1f\x7f]/.test(next) || next.includes('//') || /%(2f|5c)/i.test(next)) return planIntentTarget(fallback);
  return next;
}

export default function LoginPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const refresh = useRefreshMe();
  const toast = useToast();
  const location = useLocation();
  const [linkProof] = useState(() => {
    const access = new URLSearchParams(location.hash.slice(1)).get('access');
    const [token, secret] = access?.split('.') ?? [];
    const parsed = loginLinkVerifySchema.safeParse({ token, secret });
    return parsed.success ? parsed.data : undefined;
  });
  const [mode, setMode] = useState<'choice' | 'password' | 'code' | 'link'>(linkProof ? 'link' : 'choice');
  const [showCode, setShowCode] = useState(false);
  // O segredo vem no fragmento para não passar por logs HTTP ou pelo Referer.
  useEffect(() => {
    if (new URLSearchParams(location.hash.slice(1)).has('access')) navigate(`${location.pathname}${location.search}`, { replace: true });
  }, [location.hash, location.pathname, location.search, navigate]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [challenge, setChallenge] = useState<LoginCodeChallenge>();
  const [now, setNow] = useState(Date.now());
  const { data: pub } = useQuery({ queryKey: ['public', 'settings'], queryFn: ({ signal }) => api.get<{ signupEnabled: boolean; googleLoginEnabled?: boolean }>('/public/settings', undefined, { signal }), retry: false });
  const validEmail = loginCodeRequestSchema.safeParse({ email }).success;
  const resendIn = challenge ? Math.max(0, Math.ceil((Date.parse(challenge.resendAt) - now) / 1000)) : 0;
  const expired = !!challenge && Date.parse(challenge.expiresAt) <= now;

  useEffect(() => {
    if (mode !== 'code') return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [mode]);

  const back = () => { setMode('choice'); setShowCode(false); setPassword(''); setCode(''); setError(''); setChallenge(undefined); };
  const finish = async (redirectTo: string) => {
    await refresh();
    navigate(loginTarget(params.get('next'), redirectTo), { replace: true });
  };
  const sendCode = async () => {
    const parsed = loginCodeRequestSchema.safeParse({ email });
    if (!parsed.success || busy) return;
    setBusy(true); setError('');
    try {
      const sent = await api.post<LoginCodeChallenge>('/auth/login/code', parsed.data);
      setEmail(sent.email); setChallenge(sent); setCode(''); setNow(Date.now()); setMode('code');
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Não foi possível enviar o link. Tente novamente.');
    } finally { setBusy(false); }
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (mode === 'choice' || (mode === 'code' && !showCode)) { if (mode === 'choice' || resendIn === 0) await sendCode(); return; }
    const parsed = mode === 'password' ? loginSchema.safeParse({ email, password, remember })
      : mode === 'link' ? loginLinkVerifySchema.safeParse({ ...linkProof, remember }) : loginCodeVerifySchema.safeParse({ token: challenge?.token, code, remember });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Confira os dados informados.'); return; }
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await api.post<{ redirectTo: string }>(mode === 'password' ? '/auth/login' : mode === 'link' ? '/auth/login/link/verify' : '/auth/login/code/verify', parsed.data);
      await finish(result.redirectTo);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Não foi possível entrar. Tente novamente.');
    } finally { setBusy(false); }
  };
  const rememberField = (
    <Field orientation="horizontal">
      <Checkbox id="remember" checked={remember} onCheckedChange={(checked) => setRemember(checked === true)} disabled={busy} />
      <FieldLabel htmlFor="remember" className="font-normal">Manter conectado</FieldLabel>
    </Field>
  );
  const actionClass = 'rounded-full';

  return (
    <PublicLayout below={pub?.signupEnabled ? <>Primeira vez aqui? <Link to="/signup" className={s.link}>Cadastre-se grátis</Link></> : undefined}>
      <h1 className={mode === 'code' || mode === 'link' ? `${s.title} flex items-center justify-center gap-2` : 'sr-only'}>{mode === 'code' || mode === 'link' ? <>Link de acesso <Badge variant="secondary">Beta</Badge></> : 'Acessar Orvya'}</h1>
      {params.get('expired') && <Alert variant="warning"><TriangleAlertIcon /><AlertDescription>Sua sessão expirou. Entre novamente.</AlertDescription></Alert>}
      <GoogleErrorBanner />
      {mode === 'code' && <p className={s.text}>Caso o e-mail esteja cadastrado, você receberá um link de acesso temporário para acessar sua conta.</p>}
      {mode === 'link' && <p className={s.text}>Confirme para acessar sua conta no Orvya.</p>}
      <form onSubmit={submit} noValidate aria-label={mode === 'code' ? 'Link de acesso' : 'Entrar no Orvya'}>
        <FieldGroup className="gap-5">
          {mode !== 'link' && <Field>
            <FieldLabel htmlFor="email">E-mail</FieldLabel>
            <Input id="email" type="email" autoComplete="username" placeholder="nome@exemplo.com.br" required value={email} readOnly={mode === 'code'} disabled={busy} onChange={(e) => { setEmail(e.target.value); setError(''); }} />
          </Field>}
          {mode === 'choice' && <div className="flex flex-col gap-3">
            <Button type="submit" size="lg" block className={actionClass} loading={busy} disabled={!validEmail}>Receber link de acesso</Button>
            <Button size="lg" variant="outline" block className={`${actionClass} auth-password-button border-(--auth-provider-border) disabled:text-foreground/50 disabled:opacity-100`} disabled={!validEmail || busy} onClick={() => { setMode('password'); setError(''); }}>Acessar com senha</Button>
          </div>}
          {mode === 'password' && <>
            <Field data-invalid={!!error || undefined}>
              <FieldLabel htmlFor="password">Senha</FieldLabel>
              <PasswordInput id="password" autoComplete="current-password" autoFocus placeholder="Digite sua senha" value={password} disabled={busy} onChange={(e) => { setPassword(e.target.value); setError(''); }} aria-invalid={!!error || undefined} aria-describedby={error ? 'login-error' : undefined} />
            </Field>
            <Link to="/forgot-password" className={`text-sm text-primary-text hover:text-primary-text-hover ${s.link}`}>Esqueceu sua senha?</Link>
            {rememberField}
          </>}
          {mode === 'code' && <>
            {showCode && <Field data-invalid={!!error || undefined}>
              <FieldLabel htmlFor="code">Código de acesso</FieldLabel>
              <Input id="code" type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6} placeholder="Digite os seis dígitos" value={code} disabled={busy || expired} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setError(''); }} aria-invalid={!!error || undefined} aria-describedby="code-help login-error" />
            </Field>}
            <p id="code-help" className={s.text} role="status">{expired ? 'O link expirou. Solicite um novo link de acesso.' : resendIn > 0 ? <>Não recebeu o link? Tente reenviar em <strong>{resendIn}s</strong>.</> : 'Não recebeu o link? Você já pode solicitar um novo envio.'}</p>
            {showCode && rememberField}
          </>}
          {mode === 'link' && rememberField}
          {error && <FieldError id="login-error" role="alert">{error}</FieldError>}
          {mode !== 'choice' && <div className="grid grid-cols-2 gap-3">
            <Button size="lg" variant="outline" className={actionClass} icon={<ArrowLeft />} disabled={busy} onClick={back}>Voltar</Button>
            {mode === 'code' && !showCode ? <Button size="lg" variant="outline" className={actionClass} loading={busy} disabled={resendIn > 0} onClick={sendCode}>Reenviar link</Button>
              : <Button type="submit" size="lg" className={actionClass} loading={busy} disabled={mode === 'password' ? !validEmail || !password : mode === 'code' ? code.length !== 6 || expired : false}>Entrar</Button>}
          </div>}
          {mode === 'code' && (showCode ? <Button variant="link" className={s.link} disabled={busy} onClick={() => { setShowCode(false); setError(''); }}>Voltar ao link de acesso</Button>
            : <Button variant="link" className={s.link} disabled={busy} onClick={() => setShowCode(true)}>Usar código de acesso</Button>)}
        </FieldGroup>
      </form>
      {mode === 'choice' && pub?.googleLoginEnabled && <>
        <FieldSeparator className="my-0">OU</FieldSeparator>
        <GoogleIdentityButton next={params.get('next') || planIntentTarget('/app')} remember={remember} />
      </>}
      <p className={s.legal}>Ao entrar você concorda com os <a href="/termos" target="_blank" rel="noreferrer">Termos de Uso</a> e a <a href="/privacidade" target="_blank" rel="noreferrer">Política de Privacidade</a>.</p>
    </PublicLayout>
  );
}
