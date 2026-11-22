import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { ArrowRight, Mail, MessageSquareText } from '@orvya/ui/icons';
import { email as emailSchema, type PasswordResetChallenge, type PasswordResetChannel } from '@orvya/shared';
import { Banner, Button as AppButton, CodeInput, Field, FormStack, PageTitle, PasswordInput, PageLoading, TextInput, useToast } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { applyApiErrors } from '@/lib/forms';
import { publicStyles as s, PublicLayout } from '@/layouts/PublicLayout';
import { GoogleButton, GoogleErrorBanner } from '@/components/GoogleSignIn';
import { ErrorCard } from '@/components/ErrorCard';
import { useCodeTimer } from '@/lib/useCodeTimer';
import { accountStyles as a, OrSeparator, StepCount } from './AccountLayout';
import { navigationEmail, usePublicSettings } from './publicSettings';

function LoadingPage() {
  return <PublicLayout><PageLoading /></PublicLayout>;
}

const pwSchema = z.object({ password: z.string().min(6, 'A senha deve ter pelo menos 6 caracteres.'), confirm: z.string() }).refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'As senhas não conferem.' });
type NewPassword = { password: string; confirm: string };

type ResetRequest = PasswordResetChallenge & { email: string };

async function requestReset(emailValue: string, channel: PasswordResetChannel): Promise<ResetRequest> {
  const result = await api.post<PasswordResetChallenge>('/auth/forgot-password', { email: emailValue, channel });
  return { ...result, email: emailValue };
}

const signInAside = <>Lembrou a senha? <Link to="/login">Entrar</Link></>;

/** Título e texto de apoio centralizados das etapas da recuperação. */
function StepHeading({ step, title, children }: { step?: number; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 text-center">
      {step && <StepCount current={step} total={3} />}
      <PageTitle display>{title}</PageTitle>
      {children && <p className={a.lead}>{children}</p>}
    </div>
  );
}

/**
 * Recuperação de senha em três etapas: o e-mail da conta com o canal do código (e-mail ou, com
 * o SMS+ ligado, SMS no celular confirmado), o código de seis dígitos e a nova senha. A API confere o código ao salvar
 * a senha (`/auth/reset-password/code`); código recusado volta à etapa do código com o aviso, sem perder a senha digitada.
 */
export function ForgotPasswordPage() {
  const pub = usePublicSettings();
  const location = useLocation();
  const [email, setEmail] = useState(() => navigationEmail(location.state));
  const [request, setRequest] = useState<ResetRequest | null>(null);
  const [step, setStep] = useState<'email' | 'code' | 'password'>('email');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState('');
  const [draft, setDraft] = useState<NewPassword>({ password: '', confirm: '' });
  const smsEnabled = !!pub.data?.smsVerificationEnabled;
  const onRequest = (value: ResetRequest) => { setRequest(value); setEmail(value.email); setCode(''); setCodeError(''); setStep('code'); };
  if (request && step === 'password') {
    return <NewPasswordStep request={request} code={code} draft={draft}
      onBack={(values) => { setDraft(values); setStep('code'); }}
      onCodeRejected={(message, values) => { setDraft(values); setCodeError(message); setStep('code'); }} />;
  }
  if (request && step === 'code') {
    return <ResetCodeStep request={request} smsEnabled={smsEnabled} code={code} error={codeError} onRequest={onRequest}
      onCode={(value) => { setCode(value); setCodeError(''); }} onNext={() => setStep('password')} onBack={() => setStep('email')} />;
  }
  return <ForgotRequestStep initialEmail={email} smsEnabled={smsEnabled} onRequest={onRequest} />;
}

/** 1/3: e-mail da conta; o botão escolhe o canal do código. */
function ForgotRequestStep({ initialEmail, smsEnabled, onRequest }: { initialEmail: string; smsEnabled: boolean; onRequest: (value: ResetRequest) => void }) {
  const toast = useToast();
  const [value, setValue] = useState(initialEmail);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<PasswordResetChannel | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const send = async (channel: PasswordResetChannel) => {
    if (busy) return;
    const parsed = emailSchema.safeParse(value);
    if (!parsed.success) { setError(value.trim() ? 'Informe um e-mail válido.' : 'Informe o e-mail da sua conta.'); input.current?.focus(); return; }
    setBusy(channel); setError('');
    try { onRequest(await requestReset(parsed.data, channel)); }
    catch (e) { toast.error(errorMessage(e)); }
    finally { setBusy(null); }
  };
  return (
    <PublicLayout accountLink={signInAside}>
      <StepHeading step={1} title="Recuperar senha">
        {smsEnabled ? 'Informe o e-mail da sua conta e escolha onde receber o código para criar uma nova senha.' : 'Informe o e-mail da sua conta. Enviaremos um código e um link para você criar uma nova senha.'}
      </StepHeading>
      <form noValidate className="flex flex-col gap-5" onSubmit={(event) => { event.preventDefault(); void send('EMAIL'); }}>
        <Field htmlFor="email" label="E-mail" required error={error}>
          <TextInput id="email" ref={input} type="email" autoComplete="email" autoFocus placeholder="nome@exemplo.com.br" value={value} disabled={!!busy} onChange={(event) => { setValue(event.target.value); setError(''); }} />
        </Field>
        <AppButton type="submit" size="lg" block icon={<Mail />} loading={busy === 'EMAIL'} disabled={!!busy}>Enviar código por e-mail</AppButton>
        {smsEnabled && <>
          <OrSeparator />
          <AppButton size="lg" variant="outline" block icon={<MessageSquareText />} loading={busy === 'SMS'} disabled={!!busy} onClick={() => void send('SMS')}>Receber código por SMS</AppButton>
        </>}
      </form>
      <p className={a.centerLink}><Link to="/login">Voltar ao login</Link></p>
    </PublicLayout>
  );
}

/** 2/3: o código de seis dígitos; reenviar, trocar para o e-mail ou corrigir o endereço. */
function ResetCodeStep({ request, smsEnabled, code, error, onCode, onRequest, onNext, onBack }: {
  request: ResetRequest;
  smsEnabled: boolean;
  code: string;
  error: string;
  onCode: (value: string) => void;
  onRequest: (value: ResetRequest) => void;
  onNext: () => void;
  onBack: () => void;
}) {
  const toast = useToast();
  const sms = request.channel === 'SMS';
  const { wait, expired } = useCodeTimer(request.resendAt, request.expiresAt);
  const [resending, setResending] = useState(false);
  const [notice, setNotice] = useState('');
  const [missing, setMissing] = useState('');
  const resend = async (channel: PasswordResetChannel) => {
    if (resending) return;
    setResending(true); setNotice(''); setMissing('');
    try {
      onRequest(await requestReset(request.email, channel));
      setNotice(channel === 'SMS' ? 'Pedimos um novo código por SMS.' : 'Pedimos um novo código por e-mail.');
    } catch (e) { toast.error(errorMessage(e)); }
    finally { setResending(false); }
  };
  const next = (event: FormEvent) => {
    event.preventDefault();
    if (!/^\d{6}$/.test(code)) { setMissing('Informe o código de seis dígitos.'); return; }
    onNext();
  };
  return (
    <PublicLayout accountLink={signInAside}>
      <StepHeading step={2} title="Digite o código" />
      <Banner tone="info" icon={sms ? <MessageSquareText className="size-5 text-primary-text" /> : <Mail className="size-5 text-primary-text" />}>
        {sms
          ? <span>Se a conta de <strong className="break-words">{request.email}</strong> tiver celular confirmado, enviamos um código de seis dígitos por SMS. Se não receber em alguns minutos, peça o código por e-mail.</span>
          : <span>Se <strong className="break-words">{request.email}</strong> estiver cadastrado, enviamos um código de seis dígitos e um link para criar a nova senha. Verifique também a caixa de spam.</span>}
      </Banner>
      <form noValidate className="flex flex-col gap-5" onSubmit={next}>
        <CodeInput id="reset-code" label="Código" autoFocus error={error || missing || undefined} value={code} disabled={resending}
          hint={expired ? 'O código expirou. Peça um novo abaixo.' : sms ? 'O código é válido por 15 minutos.' : 'O código é válido por 1 hora.'}
          onChange={(value) => { onCode(value); setMissing(''); }} />
        {notice && <p role="status" className="m-0 text-sm text-muted-foreground">{notice}</p>}
        <AppButton type="submit" size="lg" block disabled={expired} iconRight={<ArrowRight />}>Continuar</AppButton>
        {wait > 0 && <p className={cn(a.note, 'text-center')}>Novo envio disponível em {wait}s.</p>}
        <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
          <AppButton variant="link" className={a.textAction} disabled={resending || wait > 0} onClick={() => void resend(request.channel)}>Reenviar código</AppButton>
          {sms && <AppButton variant="link" className={a.textAction} disabled={resending} onClick={() => void resend('EMAIL')}>Receber por e-mail</AppButton>}
        </div>
      </form>
      <AppButton variant="link" className={cn(a.textAction, 'self-center')} disabled={resending} onClick={onBack}>{smsEnabled ? 'Corrigir e-mail ou forma de envio' : 'Corrigir e-mail'}</AppButton>
    </PublicLayout>
  );
}

/** 3/3: a nova senha; a API confere o código junto. */
function NewPasswordStep({ request, code, draft, onBack, onCodeRejected }: {
  request: ResetRequest;
  code: string;
  draft: NewPassword;
  onBack: (values: NewPassword) => void;
  onCodeRejected: (message: string, values: NewPassword) => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const { register, handleSubmit, formState, setError, getValues } = useForm<NewPassword>({ resolver: zodResolver(pwSchema), defaultValues: draft });
  return (
    <PublicLayout accountLink={signInAside}>
      <StepHeading step={3} title="Criar nova senha">Escolha uma nova senha para <strong className="break-words text-foreground">{request.email}</strong>.</StepHeading>
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={handleSubmit(async (v) => {
          try {
            await api.post('/auth/reset-password/code', { token: request.token, code, password: v.password });
            toast.success('Senha redefinida. Entre com a nova senha.');
            navigate('/login', { state: { email: request.email } });
          } catch (e) {
            if (e instanceof ApiError && e.code.startsWith('RESET_CODE_')) onCodeRejected(e.message, v);
            else applyApiErrors(e, setError, toast);
          }
        })}
      >
        <Field htmlFor="password" label="Nova senha" required error={formState.errors.password?.message} hint="Mínimo de 6 caracteres.">
          <PasswordInput id="password" autoComplete="new-password" autoFocus disabled={formState.isSubmitting} {...register('password')} />
        </Field>
        <Field htmlFor="confirm" label="Confirmar senha" required error={formState.errors.confirm?.message}>
          <PasswordInput id="confirm" autoComplete="new-password" disabled={formState.isSubmitting} {...register('confirm')} />
        </Field>
        <AppButton type="submit" size="lg" block loading={formState.isSubmitting}>Salvar nova senha</AppButton>
      </form>
      <AppButton variant="link" className={cn(a.textAction, 'self-center')} disabled={formState.isSubmitting} onClick={() => onBack(getValues())}>Voltar ao código</AppButton>
    </PublicLayout>
  );
}

/** Nova senha pelo link do e-mail de recuperação. */
export function ResetPasswordPage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { register, handleSubmit, formState, setError } = useForm<NewPassword>({ resolver: zodResolver(pwSchema) });
  return (
    <PublicLayout accountLink={signInAside}>
      <StepHeading title="Criar nova senha">Escolha uma nova senha para acessar o Orvya.</StepHeading>
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={handleSubmit(async (v) => {
          try {
            await api.post('/auth/reset-password', { token, password: v.password });
            toast.success('Senha redefinida. Entre com a nova senha.');
            navigate('/login');
          } catch (e) {
            applyApiErrors(e, setError, toast);
          }
        })}
      >
        <Field htmlFor="password" label="Nova senha" required error={formState.errors.password?.message} hint="Mínimo de 6 caracteres.">
          <PasswordInput id="password" autoComplete="new-password" autoFocus disabled={formState.isSubmitting} {...register('password')} />
        </Field>
        <Field htmlFor="confirm" label="Confirmar senha" required error={formState.errors.confirm?.message}>
          <PasswordInput id="confirm" autoComplete="new-password" disabled={formState.isSubmitting} {...register('confirm')} />
        </Field>
        <AppButton type="submit" size="lg" block loading={formState.isSubmitting}>Salvar senha</AppButton>
      </form>
      <p className={a.centerLink}><Link to="/forgot-password">Pedir um novo código</Link></p>
    </PublicLayout>
  );
}

export function AcceptInvitePage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const refresh = useRefreshMe();
  const pub = usePublicSettings();
  const info = useQuery({ queryKey: ['invite', token], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ email: string; name: string; tenantName: string; hasPassword: boolean; requiresGoogle: boolean }>(`/auth/invite/${token}`, undefined, { signal }), retry: false });
  const schema = info.data?.hasPassword ? z.object({ name: z.string().min(2), password: z.string().min(1, 'Informe sua senha'), confirm: z.string().optional() }) : pwSchema.safeExtend({ name: z.string().trim().min(2, 'Informe seu nome.') });
  const { register, handleSubmit, formState, setError } = useForm<{ name: string; password: string; confirm?: string }>({ resolver: zodResolver(schema as never), values: { name: info.data?.name ?? '', password: '', confirm: '' } });
  if (info.isLoading) return <LoadingPage />;
  if (info.error)
    return (
      // O estado de erro único do design system (o mesmo do aplicativo e do Super Admin): o motivo vem da API (ex.:
      // convite expirado) ou da conexão, com a referência para o suporte.
      <PublicLayout below={<Link to="/login">Ir para o login</Link>}>
        <ErrorCard title="Não foi possível abrir o convite." error={info.error} />
      </PublicLayout>
    );
  return (
    <PublicLayout>
      <PageTitle display data-slot="public-title" className="text-center">Bem-vindo(a) ao {info.data!.tenantName}</PageTitle>
      <p className={s.text}>
        {info.data!.requiresGoogle ? 'Esta conta usa o Google. Confirme sua identidade para aceitar o convite.' : info.data!.hasPassword ? 'Confirme sua senha do Orvya para aceitar o convite.' : 'Defina seu nome e uma senha para acessar o Orvya.'} Conta: <strong>{info.data!.email}</strong>
      </p>
      <GoogleErrorBanner />
      {pub.data?.googleLoginEnabled && (
        <>
          <GoogleButton purpose="INVITE" invite={token} label="Aceitar com Google" />
          {!info.data!.requiresGoogle && <OrSeparator />}
        </>
      )}
      {info.data!.requiresGoogle ? (
        <p className={s.text}>Você também pode <Link to="/forgot-password">definir uma senha por e-mail</Link> e voltar a este convite.</p>
      ) : (
        <form
          noValidate
          onSubmit={handleSubmit(async (v) => {
            try {
              const r = await api.post<{ redirectTo: string }>('/auth/accept-invite', { token, name: v.name, password: v.password });
              await refresh();
              navigate(r.redirectTo, { replace: true });
            } catch (e) {
              applyApiErrors(e, setError, toast);
            }
          })}
        >
          <FormStack className="gap-5">
            <Field htmlFor="name" label="Nome" required error={formState.errors.name?.message}>
              <TextInput id="name" {...register('name')} disabled={info.data!.hasPassword} />
            </Field>
            <Field htmlFor="password" label="Senha" required error={formState.errors.password?.message}>
              <PasswordInput id="password" autoComplete={info.data!.hasPassword ? 'current-password' : 'new-password'} {...register('password')} />
            </Field>
            {!info.data!.hasPassword && (
              <Field htmlFor="confirm" label="Confirmar senha" required error={formState.errors.confirm?.message}>
                <PasswordInput id="confirm" autoComplete="new-password" {...register('confirm')} />
              </Field>
            )}
            <AppButton type="submit" block loading={formState.isSubmitting}>Aceitar convite</AppButton>
          </FormStack>
        </form>
      )}
    </PublicLayout>
  );
}
