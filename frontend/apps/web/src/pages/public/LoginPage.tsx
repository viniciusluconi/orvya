import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { loginSchema } from '@orvya/shared';
import { Banner, Button, Checkbox, Field, FormStack, PasswordInput, TextInput } from '@orvya/ui';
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
 * Acesso: e-mail e senha e, abaixo do "OU", o Google. O código por SMS e o link de acesso por e-mail foram removidos.
 */
export default function LoginPage() {
  // Quem chega pelo Entrar de um anúncio e cria a conta pelo Google leva a origem (lib/origin).
  captureOrigin();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const refresh = useRefreshMe();
  const location = useLocation();
  // Links de acesso antigos, enviados por e-mail: o segredo sai do endereço (não fica no histórico nem no Referer).
  useEffect(() => {
    if (new URLSearchParams(location.hash.slice(1)).has('access')) navigate(`${location.pathname}${location.search}`, { replace: true });
  }, [location.hash, location.pathname, location.search, navigate]);
  // E-mail trazido do cadastro ("Continuar para o login") ou da recuperação de senha: o foco vai direto para a senha.
  const [arrivedEmail] = useState(() => navigationEmail(location.state));
  const [email, setEmail] = useState(arrivedEmail);
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState<{ email?: string; password?: string }>({});
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const { data: pub } = usePublicSettings();
  const googleEnabled = !!pub?.googleLoginEnabled;

  const finish = async (redirectTo: string) => {
    await refresh();
    navigate(loginTarget(params.get('next'), redirectTo), { replace: true });
  };
  const emailProblem = () => (email.trim() ? 'Informe um e-mail válido.' : 'Informe seu e-mail.');
  const submitPassword = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const parsed = loginSchema.safeParse({ email, password, remember });
    if (!parsed.success) {
      const fields = new Set(parsed.error.issues.map((issue) => issue.path[0]));
      setError('');
      setInvalid({ email: fields.has('email') ? emailProblem() : undefined, password: fields.has('password') ? 'Informe sua senha.' : undefined });
      (fields.has('email') ? emailInput : passwordInput).current?.focus();
      return;
    }
    setBusy(true); setError(''); setInvalid({});
    try {
      const result = await api.post<{ redirectTo: string }>('/auth/login', parsed.data);
      await finish(result.redirectTo);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Não foi possível entrar. Tente novamente.');
    } finally { setBusy(false); }
  };
  const rememberField = <Checkbox id="remember" label="Manter conectado" checked={remember} onCheckedChange={(checked) => setRemember(checked === true)} disabled={busy} />;
  const passwordProblem = invalid.password || error;

  return (
    <PublicLayout below={pub?.signupEnabled ? <>Primeira vez aqui? <Link to="/signup" className={s.link}>Cadastre-se grátis</Link></> : undefined}>
      {params.get('expired') && <Banner tone="warning">Sua sessão expirou. Entre novamente.</Banner>}
      <GoogleErrorBanner />
      <form onSubmit={submitPassword} noValidate aria-label="Entrar no Orvya">
        <FormStack className="gap-5">
          <Field htmlFor="email" label="E-mail" error={invalid.email}>
            <TextInput ref={emailInput} id="email" type="email" autoComplete="username" placeholder="nome@exemplo.com.br" required value={email} disabled={busy}
              onChange={(e) => { setEmail(e.target.value); setError(''); setInvalid((current) => ({ ...current, email: undefined })); }} />
          </Field>
          <Field htmlFor="password" label="Senha" error={invalid.password}>
            {/* A recusa da API (e-mail ou senha errados) fica abaixo do formulário, ligada à senha. */}
            <PasswordInput ref={passwordInput} id="password" autoComplete="current-password" autoFocus={!!arrivedEmail} placeholder="Digite sua senha" value={password} disabled={busy}
              invalid={!!passwordProblem} aria-describedby={!invalid.password && error ? 'login-error' : undefined}
              onChange={(e) => { setPassword(e.target.value); setError(''); setInvalid((current) => ({ ...current, password: undefined })); }} />
          </Field>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            {rememberField}
            <Link to="/forgot-password" state={{ email }} className={`text-sm text-primary-text hover:text-primary-text-hover ${s.link}`}>Esqueceu sua senha?</Link>
          </div>
          {error && <FieldError id="login-error" role="alert">{error}</FieldError>}
          <Button type="submit" size="lg" block loading={busy} disabled={busy}>Entrar</Button>
        </FormStack>
      </form>
      {googleEnabled && <>
        <OrSeparator />
        <GoogleIdentityButton next={params.get('next') || '/app'} remember={remember} />
      </>}
      <p className={s.legal}>Ao entrar você concorda com os <a href={siteUrl('/termos')} target="_blank" rel="noreferrer">Termos de Uso</a> e a <a href={siteUrl('/privacidade')} target="_blank" rel="noreferrer">Política de Privacidade</a>.</p>
    </PublicLayout>
  );
}
