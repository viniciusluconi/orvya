import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { loginSchema } from '@orvya/shared';
import { Banner, Button, Checkbox, Field, PasswordInput, TextInput } from '@orvya/ui';
import { FieldError } from '@orvya/ui/shadcn/field';
import { api, ApiError } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { captureOrigin } from '@/lib/origin';
import { siteUrl } from '@/lib/siteLinks';
import { GoogleErrorBanner } from '@/components/GoogleSignIn';
import { GoogleIdentityButton } from '@/components/GoogleIdentityButton';
import { AppleSignInButton } from '@/components/AppleSignInButton';
import { AccessCard, AccessLogo, AccessOr, AccessPage } from './AccessFrame';
import { carriedEmail, freeTrial, safeNext, useAccessSettings } from './accessData';

type Problems = { email?: string; password?: string; form?: string };

/**
 * Entrar: o cartão com o logotipo, e-mail, senha e "Entrar", como no Astrea; abaixo, a recuperação da senha e, quando
 * ligado no Super Admin, o Google e, com o Services ID configurado, a Apple (só contas já ligadas ao ID Apple). O
 * cadastro fica na frase abaixo do cartão. Sem o mural de notícias.
 */
export default function LoginPage() {
  // Quem chega pelo "Entrar" de um anúncio e cria a conta pelo Google leva a origem do acesso (lib/origin).
  captureOrigin();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const refresh = useRefreshMe();
  const settings = useAccessSettings();
  // Links de acesso antigos, enviados por e-mail: o segredo sai do endereço (não fica no histórico nem no Referer).
  useEffect(() => {
    if (new URLSearchParams(location.hash.slice(1)).has('access'))
      navigate(`${location.pathname}${location.search}`, { replace: true });
  }, [location.hash, location.pathname, location.search, navigate]);
  // Quem volta do cadastro ou da recuperação de senha já traz o e-mail: o foco vai direto para a senha.
  const [arrivedEmail] = useState(() => carriedEmail(location.state));
  const [email, setEmail] = useState(arrivedEmail);
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<Problems>({});
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const offer = settings.data?.offer;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const parsed = loginSchema.safeParse({ email, password, remember });
    if (!parsed.success) {
      const fields = new Set(parsed.error.issues.map((issue) => issue.path[0]));
      setProblems({
        email: fields.has('email')
          ? email.trim()
            ? 'Confira o e-mail digitado.'
            : 'Informe seu e-mail.'
          : undefined,
        password: fields.has('password') ? 'Informe sua senha.' : undefined,
      });
      (fields.has('email') ? emailInput : passwordInput).current?.focus();
      return;
    }
    setBusy(true);
    setProblems({});
    try {
      const result = await api.post<{ redirectTo: string }>('/auth/login', parsed.data);
      await refresh();
      navigate(safeNext(params.get('next'), result.redirectTo), { replace: true });
    } catch (error) {
      setProblems({
        form: error instanceof ApiError ? error.message : 'Não conseguimos entrar agora. Tente de novo.',
      });
      passwordInput.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const signupLink = settings.data?.signupEnabled ? (
    <>
      Ainda não usa o Orvya? <Link to="/signup">{freeTrial(offer) ? 'Teste grátis' : 'Crie sua conta'}</Link>
    </>
  ) : undefined;

  return (
    <AccessPage aside={signupLink}>
      <AccessCard>
        <AccessLogo />
        {params.get('expired') && (
          <Banner tone="warning">Sua sessão terminou. Entre de novo para continuar de onde parou.</Banner>
        )}
        {params.get('signup') === 'confirmed' && (
          <Banner tone="success">Cadastro confirmado. Agora é só entrar.</Banner>
        )}
        <GoogleErrorBanner />
        <div className="flex flex-col gap-2">
          <form noValidate onSubmit={submit} aria-label="Entrar no Orvya" className="flex flex-col gap-4">
            <Field htmlFor="email" error={problems.email}>
              <TextInput
                ref={emailInput}
                id="email"
                type="email"
                aria-label="E-mail"
                autoComplete="username"
                placeholder="E-mail"
                value={email}
                disabled={busy}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setProblems((current) => ({ ...current, email: undefined, form: undefined }));
                }}
              />
            </Field>
            <Field htmlFor="password" error={problems.password}>
              <PasswordInput
                ref={passwordInput}
                id="password"
                aria-label="Senha"
                autoComplete="current-password"
                placeholder="Senha"
                autoFocus={!!arrivedEmail}
                value={password}
                disabled={busy}
                invalid={!!problems.form || undefined}
                aria-describedby={problems.form ? 'login-problem' : undefined}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setProblems((current) => ({ ...current, password: undefined, form: undefined }));
                }}
              />
            </Field>
            {problems.form && (
              <FieldError id="login-problem" role="alert">
                {problems.form}
              </FieldError>
            )}
            <Checkbox
              id="remember"
              label="Manter conectado neste aparelho"
              checked={remember}
              disabled={busy}
              onCheckedChange={(checked) => setRemember(checked === true)}
            />
            <Button type="submit" size="lg" block loading={busy}>
              Entrar
            </Button>
          </form>
          <Button variant="link" asChild className="self-center">
            <Link to="/forgot-password" state={{ email }}>
              Esqueceu sua senha?
            </Link>
          </Button>
        </div>
        {(settings.data?.googleLoginEnabled || settings.data?.appleLoginEnabled) && (
          <>
            <AccessOr />
            <div className="flex flex-col gap-3">
              {settings.data?.googleLoginEnabled && (
                <GoogleIdentityButton next={params.get('next') || '/app'} remember={remember} />
              )}
              {settings.data?.appleLoginEnabled && (
                <AppleSignInButton
                  remember={remember}
                  onSignedIn={(redirectTo) =>
                    navigate(safeNext(params.get('next'), redirectTo), { replace: true })
                  }
                />
              )}
            </div>
          </>
        )}
        <p className="access-legal text-center">
          Ao acessar, você aceita os{' '}
          <a href={siteUrl('/termos')} target="_blank" rel="noreferrer">
            Termos de Uso
          </a>{' '}
          e a{' '}
          <a href={siteUrl('/privacidade')} target="_blank" rel="noreferrer">
            Política de Privacidade
          </a>{' '}
          do Orvya.
        </p>
      </AccessCard>
    </AccessPage>
  );
}
