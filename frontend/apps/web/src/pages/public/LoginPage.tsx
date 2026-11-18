import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, MessageSquareText } from '@orvya/ui/icons';
import { loginSchema, loginCodeRequestSchema, loginCodeVerifySchema, type LoginCodeChallenge } from '@orvya/shared';
import { Banner, Button, Checkbox, Field, FormStack, PasswordInput, TextInput, useToast } from '@orvya/ui';
import { FieldError } from '@orvya/ui/shadcn/field';
import { api, ApiError } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { siteUrl } from '@/lib/siteLinks';
import { publicStyles as s, PublicLayout } from '@/layouts/PublicLayout';
import { GoogleErrorBanner } from '@/components/GoogleSignIn';
import { GoogleIdentityButton } from '@/components/GoogleIdentityButton';
import { OrSeparator } from './AccountLayout';
import { navigationEmail, usePublicSettings } from './publicSettings';
import { captureOrigin } from '@/lib/origin';

/** Mesmo contrato de destino interno de google-auth.service.ts; as rotas verificam o acesso. */
function loginTarget(next: string | null, fallback: string) {
  if (!next || next.length > 512 || !/^\/(app|portal|superadmin)(?:[/?#]|$)/.test(next)
    || /[\\\s\x00-\x1f\x7f]/.test(next) || next.includes('//') || /%(2f|5c)/i.test(next)) return fallback;
  return next;
}

/**
 * Acesso: e-mail e senha na tela inicial e, abaixo do "OU", as alternativas: código por SMS (SMS+ ligado; vai para o
 * celular confirmado da conta do e-mail digitado) e o Google. O link de acesso por e-mail deixou de ser enviado.
 */
export default function LoginPage() {
  // Quem chega pelo Entrar de um anúncio e cria a conta pelo Google leva a origem (lib/origin).
  captureOrigin();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const refresh = useRefreshMe();
  const toast = useToast();
  const location = useLocation();
  const [mode, setMode] = useState<'password' | 'code'>('password');
  // Links de acesso enviados por e-mail antes do SMS: o segredo sai do endereço (não fica no histórico nem no Referer).
  useEffect(() => {
    if (new URLSearchParams(location.hash.slice(1)).has('access')) navigate(`${location.pathname}${location.search}`, { replace: true });
  }, [location.hash, location.pathname, location.search, navigate]);
  // E-mail trazido do cadastro ("Continuar para o login") ou da recuperação de senha: o foco vai direto para a senha.
  const [arrivedEmail] = useState(() => navigationEmail(location.state));
  const [email, setEmail] = useState(arrivedEmail);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState<'password' | 'sms' | 'code' | null>(null);
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState<{ email?: string; password?: string }>({});
  const [challenge, setChallenge] = useState<LoginCodeChallenge>();
  const [now, setNow] = useState(Date.now());
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const { data: pub } = usePublicSettings();
  const smsEnabled = !!pub?.smsVerificationEnabled;
  const googleEnabled = !!pub?.googleLoginEnabled;
  const resendIn = challenge ? Math.max(0, Math.ceil((Date.parse(challenge.resendAt) - now) / 1000)) : 0;
  const expired = !!challenge && Date.parse(challenge.expiresAt) <= now;

  useEffect(() => {
    if (mode !== 'code') return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [mode]);

  const back = () => { setMode('password'); setCode(''); setError(''); setChallenge(undefined); };
  const finish = async (redirectTo: string) => {
    await refresh();
    navigate(loginTarget(params.get('next'), redirectTo), { replace: true });
  };
  const emailProblem = (sms: boolean) => (email.trim() ? 'Informe um e-mail válido.' : sms ? 'Informe seu e-mail para receber o código por SMS.' : 'Informe seu e-mail.');
  /** "Receber código por SMS": usa o e-mail digitado acima; a senha não é necessária. */
  const sendCode = async () => {
    if (busy) return;
    const parsed = loginCodeRequestSchema.safeParse({ email });
    if (!parsed.success) { setError(''); setInvalid({ email: emailProblem(true) }); emailInput.current?.focus(); return; }
    setBusy('sms'); setError(''); setInvalid({});
    try {
      const sent = await api.post<LoginCodeChallenge>('/auth/login/code', parsed.data);
      setEmail(sent.email); setChallenge(sent); setCode(''); setPassword(''); setNow(Date.now()); setMode('code');
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Não foi possível enviar o código. Tente novamente.');
    } finally { setBusy(null); }
  };
  const submitPassword = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const parsed = loginSchema.safeParse({ email, password, remember });
    if (!parsed.success) {
      const fields = new Set(parsed.error.issues.map((issue) => issue.path[0]));
      setError('');
      setInvalid({ email: fields.has('email') ? emailProblem(false) : undefined, password: fields.has('password') ? 'Informe sua senha.' : undefined });
      (fields.has('email') ? emailInput : passwordInput).current?.focus();
      return;
    }
    setBusy('password'); setError(''); setInvalid({});
    try {
      const result = await api.post<{ redirectTo: string }>('/auth/login', parsed.data);
      await finish(result.redirectTo);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Não foi possível entrar. Tente novamente.');
    } finally { setBusy(null); }
  };
  const submitCode = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const parsed = loginCodeVerifySchema.safeParse({ token: challenge?.token, code, remember });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Confira os dados informados.'); return; }
    setBusy('code'); setError('');
    try {
      const result = await api.post<{ redirectTo: string }>('/auth/login/code/verify', parsed.data);
      await finish(result.redirectTo);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Não foi possível entrar. Tente novamente.');
    } finally { setBusy(null); }
  };
  const rememberField = <Checkbox id="remember" label="Manter conectado" checked={remember} onCheckedChange={(checked) => setRemember(checked === true)} disabled={!!busy} />;
  // Mesma borda do botão oficial do Google, que fica logo abaixo.
  const providerButton = 'auth-password-button border-(--auth-provider-border) disabled:text-ink-neutral/50 disabled:opacity-100';
  const passwordProblem = invalid.password || error;

  return (
    <PublicLayout below={pub?.signupEnabled ? <>Primeira vez aqui? <Link to="/signup" className={s.link}>Cadastre-se grátis</Link></> : undefined}>
      <h1 className={mode === 'code' ? s.title : 'sr-only'}>{mode === 'code' ? 'Código de acesso' : 'Acessar Orvya'}</h1>
      {params.get('expired') && <Banner tone="warning">Sua sessão expirou. Entre novamente.</Banner>}
      <GoogleErrorBanner />
      {mode === 'password' ? <>
        <form onSubmit={submitPassword} noValidate aria-label="Entrar no Orvya">
          <FormStack className="gap-5">
            <Field htmlFor="email" label="E-mail" error={invalid.email}>
              <TextInput ref={emailInput} id="email" type="email" autoComplete="username" placeholder="nome@exemplo.com.br" required value={email} disabled={!!busy}
                onChange={(e) => { setEmail(e.target.value); setError(''); setInvalid((current) => ({ ...current, email: undefined })); }} />
            </Field>
            <Field htmlFor="password" label="Senha" error={invalid.password}>
              {/* A recusa da API (e-mail ou senha errados) fica abaixo do formulário, ligada à senha. */}
              <PasswordInput ref={passwordInput} id="password" autoComplete="current-password" autoFocus={!!arrivedEmail} placeholder="Digite sua senha" value={password} disabled={!!busy}
                invalid={!!passwordProblem} aria-describedby={!invalid.password && error ? 'login-error' : undefined}
                onChange={(e) => { setPassword(e.target.value); setError(''); setInvalid((current) => ({ ...current, password: undefined })); }} />
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              {rememberField}
              <Link to="/forgot-password" state={{ email }} className={`text-sm text-primary-text hover:text-primary-text-hover ${s.link}`}>Esqueceu sua senha?</Link>
            </div>
            {error && <FieldError id="login-error" role="alert">{error}</FieldError>}
            <Button type="submit" size="lg" block loading={busy === 'password'} disabled={!!busy}>Entrar</Button>
          </FormStack>
        </form>
        {(smsEnabled || googleEnabled) && <>
          <OrSeparator />
          <div className="flex flex-col gap-3">
            {smsEnabled && <Button size="lg" variant="outline" block className={providerButton} icon={<MessageSquareText />} loading={busy === 'sms'} disabled={!!busy} onClick={() => void sendCode()}>Receber código por SMS</Button>}
            {googleEnabled && <GoogleIdentityButton next={params.get('next') || '/app'} remember={remember} />}
          </div>
        </>}
      </> : <>
        <p className={s.text}>Se a conta tiver celular confirmado, enviamos um código de seis dígitos por SMS. Ele vale por 10 minutos e para um único acesso.</p>
        <form onSubmit={submitCode} noValidate aria-label="Entrar com código por SMS">
          <FormStack className="gap-5">
            <Field htmlFor="email" label="E-mail">
              <TextInput id="email" type="email" autoComplete="username" value={email} readOnly disabled={!!busy} />
            </Field>
            <Field htmlFor="code" label="Código de acesso">
              <TextInput id="code" type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6} placeholder="Digite os seis dígitos" value={code} disabled={!!busy || expired}
                onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setError(''); }} invalid={!!error} aria-describedby="code-help login-error" />
            </Field>
            <p id="code-help" className={s.text} role="status">{expired ? 'O código expirou. Solicite um novo código.' : resendIn > 0 ? <>Não recebeu o SMS? Tente reenviar em <strong>{resendIn}s</strong>.</> : 'Não recebeu o SMS? Você já pode solicitar um novo envio.'}</p>
            {rememberField}
            {error && <FieldError id="login-error" role="alert">{error}</FieldError>}
            <div className="grid grid-cols-2 gap-3">
              <Button size="lg" variant="outline" icon={<ArrowLeft />} disabled={!!busy} onClick={back}>Voltar</Button>
              <Button type="submit" size="lg" loading={busy === 'code'} disabled={!!busy || code.length !== 6 || expired}>Entrar</Button>
            </div>
            <Button variant="link" className={s.link} loading={busy === 'sms'} disabled={!!busy || resendIn > 0} onClick={() => void sendCode()}>Reenviar código</Button>
          </FormStack>
        </form>
      </>}
      <p className={s.legal}>Ao entrar você concorda com os <a href={siteUrl('/termos')} target="_blank" rel="noreferrer">Termos de Uso</a> e a <a href={siteUrl('/privacidade')} target="_blank" rel="noreferrer">Política de Privacidade</a>.</p>
    </PublicLayout>
  );
}
