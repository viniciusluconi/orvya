import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Banner, Button, Field, PasswordInput, Spinner, TextInput } from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { GoogleButton, GoogleErrorBanner } from '@/components/GoogleSignIn';
import { ErrorCard } from '@/components/ErrorCard';
import { AccessCard, AccessHeading, AccessOr, AccessPage, PasswordTips } from './AccessFrame';
import { useAccessSettings } from './accessData';

type Invite = {
  email: string;
  name: string;
  tenantName: string;
  hasPassword: boolean;
  requiresGoogle: boolean;
  requiresApple?: boolean;
};
type Problems = Partial<Record<'name' | 'password' | 'confirm' | 'form', string>>;

/**
 * Convite de um escritório (`/invite/:token`). Quem ainda não tem senha define o nome e a senha; quem já usa o Orvya
 * confirma a senha atual; contas só do Google aceitam pelo Google; contas só da Apple definem antes uma senha por e-mail.
 */
export function InvitePage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const refresh = useRefreshMe();
  const settings = useAccessSettings();
  const info = useQuery({
    queryKey: ['invite', token],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Invite>(`/auth/invite/${token}`, undefined, { signal }),
    retry: false,
  });
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [problems, setProblems] = useState<Problems>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (info.data?.name) setName((current) => current || info.data.name);
  }, [info.data?.name]);

  if (info.isPending)
    return (
      <AccessPage brand="login">
        <AccessCard>
          <Spinner label="Abrindo o convite…" />
        </AccessCard>
      </AccessPage>
    );
  if (info.isError) {
    return (
      <AccessPage brand="login" aside={<Link to="/login">Ir para o login</Link>}>
        <AccessCard>
          <ErrorCard
            title="Não foi possível abrir o convite."
            error={info.error}
            onRetry={() => void info.refetch()}
          />
        </AccessCard>
      </AccessPage>
    );
  }
  const invite = info.data;
  const google = !!settings.data?.googleLoginEnabled;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const found: Problems = {};
    if (!invite.hasPassword && name.trim().length < 2) found.name = 'Informe seu nome.';
    if (invite.hasPassword ? !password : [...password].length < 6)
      found.password = invite.hasPassword
        ? 'Informe sua senha.'
        : 'A senha deve ter pelo menos 6 caracteres.';
    else if (!invite.hasPassword && confirm !== password) found.confirm = 'As senhas não conferem.';
    if (Object.keys(found).length) {
      setProblems(found);
      return;
    }
    setBusy(true);
    setProblems({});
    try {
      const result = await api.post<{ redirectTo: string }>('/auth/accept-invite', {
        token,
        name: name.trim(),
        password,
      });
      await refresh();
      navigate(result.redirectTo, { replace: true });
    } catch (error) {
      const fields = error instanceof ApiError && error.code === 'VALIDATION_ERROR' ? error.fieldErrors : {};
      setProblems(
        fields.name || fields.password
          ? { name: fields.name, password: fields.password }
          : { form: errorMessage(error) },
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <AccessPage
      brand="login"
      size="wide"
      aside={
        <>
          Já tem acesso? <Link to="/login">Entrar</Link>
        </>
      }
    >
      <AccessCard labelledBy="invite-title">
        <AccessHeading id="invite-title" title={`Bem-vindo(a) ao ${invite.tenantName}`}>
          {invite.requiresGoogle
            ? 'Esta conta entra pelo Google. Confirme com ele para aceitar o convite.'
            : invite.requiresApple
              ? 'Esta conta entra pela Apple e ainda não tem senha. Para aceitar o convite, defina uma senha por e-mail.'
              : invite.hasPassword
                ? 'Você já usa o Orvya: confirme sua senha para entrar no escritório.'
                : 'Falta pouco: defina seu nome e uma senha para começar.'}{' '}
          Conta: <strong className="text-foreground">{invite.email}</strong>
        </AccessHeading>
        <GoogleErrorBanner />
        {google && <GoogleButton purpose="INVITE" invite={token} label="Continuar com o Google" />}
        {invite.requiresGoogle || invite.requiresApple ? (
          <p className="access-legal">
            {invite.requiresGoogle && 'Prefere usar uma senha? '}
            <Link className="access-inline-link" to="/forgot-password" state={{ email: invite.email }}>
              Defina uma senha por e-mail
            </Link>{' '}
            e volte a este convite.
          </p>
        ) : (
          <>
            {google && <AccessOr />}
            <form noValidate className="flex flex-col gap-5" aria-labelledby="invite-title" onSubmit={submit}>
              <Field htmlFor="name" label="Seu nome" required error={problems.name}>
                <TextInput
                  id="name"
                  autoComplete="name"
                  maxLength={120}
                  value={name}
                  disabled={busy || invite.hasPassword}
                  onChange={(event) => {
                    setName(event.target.value);
                    setProblems({});
                  }}
                />
              </Field>
              <Field
                htmlFor="password"
                label={invite.hasPassword ? 'Sua senha do Orvya' : 'Crie uma senha'}
                required
                hint={invite.hasPassword ? undefined : 'Use pelo menos 6 caracteres.'}
                error={problems.password}
              >
                <PasswordInput
                  id="password"
                  autoComplete={invite.hasPassword ? 'current-password' : 'new-password'}
                  value={password}
                  disabled={busy}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    setProblems({});
                  }}
                />
              </Field>
              {!invite.hasPassword && (
                <>
                  <PasswordTips value={password} />
                  <Field htmlFor="confirm" label="Confirmar senha" required error={problems.confirm}>
                    <PasswordInput
                      id="confirm"
                      autoComplete="new-password"
                      value={confirm}
                      disabled={busy}
                      onChange={(event) => {
                        setConfirm(event.target.value);
                        setProblems({});
                      }}
                    />
                  </Field>
                </>
              )}
              {problems.form && <Banner tone="danger">{problems.form}</Banner>}
              <Button type="submit" size="lg" block loading={busy}>
                Aceitar convite
              </Button>
            </form>
          </>
        )}
      </AccessCard>
    </AccessPage>
  );
}
