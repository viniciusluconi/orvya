import { useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { email as emailSchema, type PasswordResetChallenge } from '@orvya/shared';
import { Banner, Button, CodeInput, Field, PasswordInput, TextInput, useToast } from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useCodeTimer } from '@/lib/useCodeTimer';
import { AccessActions, AccessCard, AccessHeaderLink, AccessHeading, AccessPage, PasswordTips } from './AccessFrame';
import { carriedEmail } from './accessData';
import { useAccessPreview, type AccessPreviewScreen } from './accessPreview';

type ResetRequest = PasswordResetChallenge & { email: string };
type NewPassword = { password: string; confirm: string };

/** "Lembrou a senha? Entrar", abaixo do formulário; na prévia do Super Admin, passa para a tela de login da prévia. */
function LoginAside() {
  const preview = useAccessPreview();
  return (
    <>
      Lembrou a senha?{' '}
      <Link to="/login" onClick={() => preview?.go('login')}>
        Entrar
      </Link>
    </>
  );
}
const loginAside = <LoginAside />;
/** "Entrar" no canto direito do topo (modelo do Cloudflare, 17/12/2026). */
const loginHeader = <AccessHeaderLink to="/login">Entrar</AccessHeaderLink>;

/** A senha nova também troca o link da agenda (iCal): a assinatura feita em outro calendário para de atualizar. */
const RESET_DONE =
  'Senha redefinida. Entre com a nova senha. Se você assina a agenda do Orvya em outro calendário, copie o novo link em Meu perfil › Agenda.';

async function requestReset(email: string): Promise<ResetRequest> {
  return { ...(await api.post<PasswordResetChallenge>('/auth/forgot-password', { email })), email };
}

/** Confere a nova senha antes de enviar: 6 caracteres no mínimo e a confirmação igual. */
function checkNewPassword({ password, confirm }: NewPassword): Partial<NewPassword> | null {
  if ([...password].length < 6) return { password: 'A senha deve ter pelo menos 6 caracteres.' };
  if (confirm !== password) return { confirm: 'As senhas não conferem.' };
  return null;
}

/** Nova senha e confirmação, com as dicas de senha forte. */
function NewPasswordFields({
  value,
  onChange,
  problems,
  disabled,
}: {
  value: NewPassword;
  onChange: (value: NewPassword) => void;
  problems: Partial<NewPassword>;
  disabled?: boolean;
}) {
  return (
    <>
      <Field
        htmlFor="password"
        label="Nova senha"
        required
        hint="Use pelo menos 6 caracteres."
        error={problems.password}
      >
        <PasswordInput
          id="password"
          autoComplete="new-password"
          autoFocus
          value={value.password}
          disabled={disabled}
          onChange={(event) => onChange({ ...value, password: event.target.value })}
        />
      </Field>
      <PasswordTips value={value.password} />
      <Field htmlFor="confirm" label="Confirmar senha" required error={problems.confirm}>
        <PasswordInput
          id="confirm"
          autoComplete="new-password"
          value={value.confirm}
          disabled={disabled}
          onChange={(event) => onChange({ ...value, confirm: event.target.value })}
        />
      </Field>
    </>
  );
}

/**
 * Recuperar a senha em três etapas, no cartão com a barra de andamento: o e-mail da conta, o código de seis dígitos que
 * chega por e-mail (junto com um link) e a nova senha. A API confere o código ao salvar a senha; código recusado volta à
 * etapa do código com o aviso, sem perder a senha digitada.
 */
export function ForgotPasswordPage() {
  const location = useLocation();
  const [email, setEmail] = useState(() => carriedEmail(location.state));
  const [request, setRequest] = useState<ResetRequest | null>(null);
  const [step, setStep] = useState<'email' | 'code' | 'password'>('email');
  const [code, setCode] = useState('');
  const [codeProblem, setCodeProblem] = useState('');
  const [draft, setDraft] = useState<NewPassword>({ password: '', confirm: '' });
  const received = (value: ResetRequest) => {
    setRequest(value);
    setEmail(value.email);
    setCode('');
    setCodeProblem('');
    setStep('code');
  };
  if (request && step === 'password') {
    return (
      <NewPasswordStep
        request={request}
        code={code}
        draft={draft}
        setDraft={setDraft}
        onBack={() => setStep('code')}
        onCodeRejected={(message) => {
          setCodeProblem(message);
          setStep('code');
        }}
      />
    );
  }
  if (request && step === 'code') {
    return (
      <CodeStep
        request={request}
        code={code}
        problem={codeProblem}
        onReceived={received}
        onCode={(value) => {
          setCode(value);
          setCodeProblem('');
        }}
        onNext={() => setStep('password')}
        onBack={() => setStep('email')}
      />
    );
  }
  return <EmailStep initial={email} onReceived={received} />;
}

/** 1: e-mail da conta. */
function EmailStep({ initial, onReceived }: { initial: string; onReceived: (value: ResetRequest) => void }) {
  const toast = useToast();
  const [value, setValue] = useState(initial);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const preview = useAccessPreview();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (preview) return onReceived(previewRequest(value.trim() || PREVIEW_EMAIL));
    const parsed = emailSchema.safeParse(value);
    if (!parsed.success) {
      setProblem(value.trim() ? 'Confira o e-mail digitado.' : 'Informe o e-mail da sua conta.');
      input.current?.focus();
      return;
    }
    setBusy(true);
    setProblem('');
    try {
      onReceived(await requestReset(parsed.data));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AccessPage brand="login" showcase="login" headerEnd={loginHeader} aside={loginAside}>
      <AccessCard
        progress={{ step: 1, total: 3, label: 'Andamento da recuperação' }}
        labelledBy="reset-title"
      >
        <AccessHeading id="reset-title" title="Vamos recuperar o seu acesso">
          Informe o e-mail da conta. Enviamos para ele um código e um link para criar uma nova senha.
        </AccessHeading>
        <form noValidate className="flex flex-col gap-5" aria-labelledby="reset-title" onSubmit={submit}>
          <Field htmlFor="email" label="E-mail" required error={problem}>
            <TextInput
              ref={input}
              id="email"
              type="email"
              autoComplete="email"
              autoFocus
              placeholder="voce@escritorio.com.br"
              value={value}
              disabled={busy}
              onChange={(event) => {
                setValue(event.target.value);
                setProblem('');
              }}
            />
          </Field>
          <Button type="submit" size="lg" block loading={busy}>
            Enviar código por e-mail
          </Button>
        </form>
        <Button variant="link" asChild className="self-center">
          <Link to="/login" onClick={() => preview?.go('login')}>
            Voltar ao login
          </Link>
        </Button>
      </AccessCard>
    </AccessPage>
  );
}

/** 2: o código de seis dígitos; reenviar ou corrigir o endereço. */
function CodeStep({
  request,
  code,
  problem,
  onCode,
  onReceived,
  onNext,
  onBack,
}: {
  request: ResetRequest;
  code: string;
  problem: string;
  onCode: (value: string) => void;
  onReceived: (value: ResetRequest) => void;
  onNext: () => void;
  onBack: () => void;
}) {
  const toast = useToast();
  const { wait, expired } = useCodeTimer(request.resendAt, request.expiresAt);
  const [resending, setResending] = useState(false);
  const [notice, setNotice] = useState('');
  const [missing, setMissing] = useState('');
  const preview = useAccessPreview();
  const resend = async () => {
    if (resending) return;
    if (preview) return setNotice('Pedimos um novo código. Ele chega em instantes.');
    setResending(true);
    setNotice('');
    setMissing('');
    try {
      onReceived(await requestReset(request.email));
      setNotice('Pedimos um novo código. Ele chega em instantes.');
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setResending(false);
    }
  };
  return (
    <AccessPage brand="login" showcase="login" headerEnd={loginHeader} aside={loginAside}>
      <AccessCard
        progress={{ step: 2, total: 3, label: 'Andamento da recuperação' }}
        labelledBy="reset-title"
      >
        <AccessHeading id="reset-title" title="Digite o código">
          Se <strong className="text-foreground">{request.email}</strong> tiver conta no Orvya, o código de
          seis dígitos e o link já estão a caminho. Confira também o spam.
        </AccessHeading>
        <form
          noValidate
          className="flex flex-col gap-5"
          aria-labelledby="reset-title"
          onSubmit={(event) => {
            event.preventDefault();
            if (!/^\d{6}$/.test(code)) {
              setMissing('Digite os seis números do código.');
              return;
            }
            onNext();
          }}
        >
          <CodeInput
            id="reset-code"
            label="Código recebido"
            autoFocus
            value={code}
            disabled={resending}
            error={problem || missing || undefined}
            hint={expired ? 'O código venceu. Peça outro abaixo.' : 'O código vale por 1 hora.'}
            onChange={(value) => {
              onCode(value);
              setMissing('');
            }}
          />
          {notice && (
            <p role="status" className="m-0 text-sm text-muted-foreground">
              {notice}
            </p>
          )}
          <Button type="submit" size="lg" block disabled={expired}>
            Continuar
          </Button>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <Button
              variant="link"
              className="px-0"
              disabled={resending || wait > 0}
              onClick={() => void resend()}
            >
              {wait > 0 ? `Reenviar em ${wait} s` : 'Reenviar código'}
            </Button>
            <Button variant="link" className="px-0" disabled={resending} onClick={onBack}>
              Corrigir e-mail
            </Button>
          </div>
        </form>
      </AccessCard>
    </AccessPage>
  );
}

/** 3: a nova senha; a API confere o código junto. */
function NewPasswordStep({
  request,
  code,
  draft,
  setDraft,
  onBack,
  onCodeRejected,
}: {
  request: ResetRequest;
  code: string;
  draft: NewPassword;
  setDraft: (value: NewPassword) => void;
  onBack: () => void;
  onCodeRejected: (message: string) => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const [problems, setProblems] = useState<Partial<NewPassword>>({});
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const preview = useAccessPreview();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const found = checkNewPassword(draft);
    if (found) {
      setProblems(found);
      return;
    }
    if (preview) return preview.go('login');
    setBusy(true);
    setProblems({});
    setFailure('');
    try {
      await api.post('/auth/reset-password/code', { token: request.token, code, password: draft.password });
      toast.success(RESET_DONE);
      navigate('/login', { state: { email: request.email } });
    } catch (error) {
      if (error instanceof ApiError && error.code.startsWith('RESET_CODE_')) onCodeRejected(error.message);
      else if (error instanceof ApiError && error.fieldErrors.password)
        setProblems({ password: error.fieldErrors.password });
      else setFailure(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AccessPage brand="login" showcase="login" headerEnd={loginHeader} aside={loginAside}>
      <AccessCard
        progress={{ step: 3, total: 3, label: 'Andamento da recuperação' }}
        labelledBy="reset-title"
      >
        <AccessHeading id="reset-title" title="Criar nova senha">
          Escolha a nova senha de <strong className="text-foreground">{request.email}</strong>.
        </AccessHeading>
        <form noValidate className="flex flex-col gap-5" aria-labelledby="reset-title" onSubmit={submit}>
          <NewPasswordFields
            value={draft}
            disabled={busy}
            problems={problems}
            onChange={(value) => {
              setDraft(value);
              setProblems({});
            }}
          />
          {failure && <Banner tone="danger">{failure}</Banner>}
          <AccessActions onBack={onBack} backLabel="Voltar ao código" backDisabled={busy}>
            <Button type="submit" size="lg" loading={busy}>
              Salvar nova senha
            </Button>
          </AccessActions>
        </form>
      </AccessCard>
    </AccessPage>
  );
}

/** Nova senha pelo link do e-mail de recuperação (`/reset-password/:token`). */
export function ResetPasswordPage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [draft, setDraft] = useState<NewPassword>({ password: '', confirm: '' });
  const [problems, setProblems] = useState<Partial<NewPassword>>({});
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const preview = useAccessPreview();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const found = checkNewPassword(draft);
    if (found) {
      setProblems(found);
      return;
    }
    if (preview) return preview.go('login');
    setBusy(true);
    setProblems({});
    setFailure('');
    try {
      await api.post('/auth/reset-password', { token, password: draft.password });
      toast.success(RESET_DONE);
      navigate('/login');
    } catch (error) {
      if (error instanceof ApiError && error.fieldErrors.password)
        setProblems({ password: error.fieldErrors.password });
      else setFailure(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AccessPage brand="login" showcase="login" headerEnd={loginHeader} aside={loginAside}>
      <AccessCard labelledBy="reset-title">
        <AccessHeading id="reset-title" title="Criar nova senha">
          Depois de salvar, você entra com a senha nova em qualquer aparelho.
        </AccessHeading>
        <form noValidate className="flex flex-col gap-5" aria-labelledby="reset-title" onSubmit={submit}>
          <NewPasswordFields
            value={draft}
            disabled={busy}
            problems={problems}
            onChange={(value) => {
              setDraft(value);
              setProblems({});
            }}
          />
          {failure && <Banner tone="danger">{failure}</Banner>}
          <Button type="submit" size="lg" block loading={busy}>
            Salvar senha
          </Button>
        </form>
        <Button variant="link" asChild className="self-center">
          <Link to="/forgot-password" onClick={() => preview?.go('forgot-email')}>
            Pedir um novo código
          </Link>
        </Button>
      </AccessCard>
    </AccessPage>
  );
}

const PREVIEW_EMAIL = 'maria@escritorio.com.br';

/** Pedido de recuperação de exemplo, só para a prévia: o código vale 1 hora e pode ser reenviado em 45 s. */
function previewRequest(email: string): ResetRequest {
  return {
    token: 'previa',
    email,
    expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
    resendAt: new Date(Date.now() + 45_000).toISOString(),
  };
}

/**
 * Telas da recuperação da senha na prévia do Super Admin (Telas de acesso): as mesmas etapas acima, com um pedido de
 * exemplo e sem chamar a API. Os botões passam para a tela seguinte da prévia.
 */
export function PasswordPreview({ screen }: { screen: AccessPreviewScreen }) {
  const preview = useAccessPreview()!;
  const [request, setRequest] = useState<ResetRequest>(() => previewRequest(PREVIEW_EMAIL));
  const [code, setCode] = useState('');
  const [draft, setDraft] = useState<NewPassword>({ password: '', confirm: '' });
  switch (screen) {
    case 'forgot-email':
      return (
        <EmailStep
          initial={request.email}
          onReceived={(value) => {
            setRequest(value);
            preview.go('forgot-code');
          }}
        />
      );
    case 'forgot-code':
      return (
        <CodeStep
          request={request}
          code={code}
          problem=""
          onCode={setCode}
          onReceived={setRequest}
          onNext={() => preview.go('forgot-password')}
          onBack={() => preview.go('forgot-email')}
        />
      );
    case 'forgot-password':
      return (
        <NewPasswordStep
          request={request}
          code={code}
          draft={draft}
          setDraft={setDraft}
          onBack={() => preview.go('forgot-code')}
          onCodeRejected={() => preview.go('forgot-code')}
        />
      );
    case 'reset-link':
      return <ResetPasswordPage />;
    default:
      return null;
  }
}
