import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { loginSchema } from '@orvya/shared';
import { Banner, Button, Checkbox, Field, PasswordInput, TextInput } from '@orvya/ui';
import { FieldError } from '@orvya/ui/shadcn/field';
import { api, ApiError } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { captureOrigin } from '@/lib/origin';
import { siteUrl } from '@/lib/siteLinks';
import { GoogleButton, GoogleErrorBanner } from '@/components/GoogleSignIn';
import { AppleSignInButton } from '@/components/AppleSignInButton';
import { AccessCard, AccessHeading, AccessOr, AccessPage, AccessTrust } from './AccessFrame';
import { forgetLastEmail, readLastLogin, rememberLastLogin } from './lastLogin';
import { useAccessPreview } from './accessPreview';
import { carriedEmail, freeTrial, safeNext, useAccessSettings } from './accessData';

type Problems = { email?: string; password?: string; form?: string };

/**
 * Entrar: título, e-mail e senha com rótulos visíveis (a recuperação da senha ao lado do rótulo) e "Entrar"; quando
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
  // Prévia do Super Admin (Telas de acesso): nada vai para a API e os links passam para a tela seguinte da prévia.
  const preview = useAccessPreview();
  // Links de acesso antigos, enviados por e-mail: o segredo sai do endereço (não fica no histórico nem no Referer).
  useEffect(() => {
    if (new URLSearchParams(location.hash.slice(1)).has('access'))
      navigate(`${location.pathname}${location.search}`, { replace: true });
  }, [location.hash, location.pathname, location.search, navigate]);
  // Quem volta do cadastro ou da recuperação de senha já traz o e-mail: o foco vai direto para a senha.
  const [arrivedEmail] = useState(() => carriedEmail(location.state));
  // Último jeito de entrar neste aparelho: marca "Usado da última vez" e, com o e-mail guardado, "Continuar como".
  const [last, setLast] = useState(() => (preview ? null : readLastLogin()));
  const knownEmail = !arrivedEmail && last?.method === 'password' ? (last.email ?? '') : '';
  const [email, setEmail] = useState(arrivedEmail || knownEmail);
  const [asKnown, setAsKnown] = useState(!!knownEmail);
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<Problems>({});
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const offer = settings.data?.offer;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || preview) return;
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
      rememberLastLogin('password', remember ? parsed.data.email : undefined);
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
      Ainda não usa o Orvya?{' '}
      <Link to="/signup" onClick={() => preview?.go('signup-identity')}>
        {freeTrial(offer) ? 'Teste grátis' : 'Crie sua conta'}
      </Link>
    </>
  ) : undefined;

  return (
    <AccessPage aside={signupLink} showcase="login">
      <AccessCard labelledBy="login-title">
        <AccessHeading id="login-title" title="Entrar no Orvya">
          {greeting()}! Que bom ter você de volta.
        </AccessHeading>
        {params.get('expired') && (
          <Banner tone="warning">Sua sessão terminou. Entre de novo para continuar de onde parou.</Banner>
        )}
        {params.get('signup') === 'confirmed' && (
          <Banner tone="success">Cadastro confirmado. Agora é só entrar.</Banner>
        )}
        <GoogleErrorBanner />
        <form noValidate onSubmit={submit} aria-labelledby="login-title" className="flex flex-col gap-5">
          {asKnown ? (
            <div className="access-account">
              <span className="access-account-avatar" aria-hidden>
                {email.charAt(0).toUpperCase()}
              </span>
              <span className="access-account-text">
                <small>Continuar como</small>
                <strong>{email}</strong>
              </span>
              <Button
                variant="link"
                size="inline"
                onClick={() => {
                  forgetLastEmail();
                  setLast(readLastLogin());
                  setAsKnown(false);
                  setEmail('');
                  setTimeout(() => emailInput.current?.focus());
                }}
              >
                Trocar
              </Button>
            </div>
          ) : (
            <Field htmlFor="email" label="E-mail" error={problems.email}>
              <TextInput
                ref={emailInput}
                id="email"
                type="email"
                autoComplete="username"
                placeholder="voce@escritorio.com.br"
                value={email}
                disabled={busy}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setProblems((current) => ({ ...current, email: undefined, form: undefined }));
                }}
              />
            </Field>
          )}
          <Field
            htmlFor="password"
            label="Senha"
            error={problems.password}
            labelExtra={
              <Link
                className="access-label-link"
                to="/forgot-password"
                state={{ email }}
                onClick={() => preview?.go('forgot-email')}
              >
                Esqueceu a senha?
              </Link>
            }
          >
            <PasswordInput
              ref={passwordInput}
              id="password"
              autoComplete="current-password"
              autoFocus={!!arrivedEmail || asKnown}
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
        {(settings.data?.googleLoginEnabled || settings.data?.appleLoginEnabled) && (
          <>
            <AccessOr label="ou continuar com" />
            {/* Google e Apple em quadrados só com o logo (17/12/2026; antes, botões largos e o do Google oficial). */}
            <div className="access-social">
              {settings.data?.googleLoginEnabled && (
                <LastUsed when={last?.method === 'google'}>
                  <GoogleButton
                    tile
                    label="Entrar com o Google"
                    next={params.get('next') || '/app'}
                    remember={remember}
                    onStart={() => rememberLastLogin('google')}
                  />
                </LastUsed>
              )}
              {settings.data?.appleLoginEnabled && (
                <LastUsed when={last?.method === 'apple'}>
                  <AppleSignInButton
                    tile
                    remember={remember}
                    onSignedIn={(redirectTo) => {
                      rememberLastLogin('apple');
                      navigate(safeNext(params.get('next'), redirectTo), { replace: true });
                    }}
                  />
                </LastUsed>
              )}
            </div>
          </>
        )}
        <AccessTrust />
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

/** Saudação pela hora do aparelho, no título do login. */
function greeting(hour = new Date().getHours()) {
  if (hour >= 5 && hour < 12) return 'Bom dia';
  if (hour >= 12 && hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

/** Selo "Usado da última vez" no canto do botão do jeito de entrar usado antes neste aparelho. */
function LastUsed({ when, children }: { when: boolean; children: ReactNode }) {
  if (!when) return <>{children}</>;
  return (
    <div className="access-last-used">
      {children}
      <span className="access-last-used-badge">Usado da última vez</span>
    </div>
  );
}
