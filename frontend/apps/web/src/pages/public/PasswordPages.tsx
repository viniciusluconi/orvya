import { useEffect, useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { CircleAlertIcon } from '@orvya/ui/icons';
import { email, signupDetailsSchema, googleSignupDetailsSchema, type PasswordResetChallenge, type PasswordResetChannel } from '@orvya/shared';
import { PasswordInput, useToast } from '@orvya/ui';
import { Alert, AlertDescription } from '@orvya/ui/shadcn/alert';
import { Button } from '@orvya/ui/shadcn/button';
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@orvya/ui/shadcn/field';
import { Input } from '@orvya/ui/shadcn/input';
import { RadioGroup, RadioGroupItem } from '@orvya/ui/shadcn/radio-group';
import { Spinner } from '@orvya/ui/shadcn/spinner';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { applyApiErrors } from '@/lib/forms';
import { publicStyles as s, PublicLayout } from '@/layouts/PublicLayout';
import { GoogleButton, GoogleErrorBanner, OrDivider } from '@/components/GoogleSignIn';
import { FormField, PhoneInput } from './formParts';
import { useCodeTimer } from '@/lib/useCodeTimer';
import { readSignupChallenge, saveSignupChallenge, SignupVerificationStep, type SignupChallenge } from './SignupSteps';

/** `smsVerificationEnabled`: SMS+ ligado (cadastro confirmado por SMS e recuperação de senha também por SMS). */
type PublicSettings = { signupEnabled: boolean; googleLoginEnabled?: boolean; smsVerificationEnabled?: boolean; offer?: { trialEnabled: boolean; trialDays: number } };
const usePublicSettings = () => useQuery({ queryKey: ['public', 'settings'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<PublicSettings>('/public/settings', undefined, { signal }), retry: false });

/** Botão de envio com indicador de carregamento (mesmo padrão do LoginPage). */
function SubmitButton({ busy, children }: { busy: boolean; children: string }) {
  return (
    <Button type="submit" className="w-full" disabled={busy} aria-busy={busy || undefined}>
      {busy && <Spinner aria-hidden="true" />}
      {children}
    </Button>
  );
}

function LoadingPage() {
  return <PublicLayout><div className="flex items-center justify-center"><Spinner className="size-6" /></div></PublicLayout>;
}

function ErrorNotice({ children }: { children: string }) {
  return (
    <Alert role="note" variant="destructive">
      <CircleAlertIcon />
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

const pwSchema = z.object({ password: z.string().min(6, 'A senha deve ter pelo menos 6 caracteres.'), confirm: z.string() }).refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'As senhas não conferem.' });

type ResetRequest = PasswordResetChallenge & { email: string };

/**
 * Recuperação de senha em duas etapas: o e-mail da conta e, com o SMS+ ligado, a escolha entre receber o código por
 * e-mail (que também traz o link) ou por SMS no celular confirmado; depois, o código e a nova senha.
 */
export function ForgotPasswordPage() {
  const pub = usePublicSettings();
  const [request, setRequest] = useState<ResetRequest | null>(null);
  const [initial, setInitial] = useState<{ email: string; channel: PasswordResetChannel }>({ email: '', channel: 'EMAIL' });
  if (request) return <ResetCodeStep request={request} smsEnabled={!!pub.data?.smsVerificationEnabled} onRequest={setRequest} onBack={() => { setInitial({ email: request.email, channel: request.channel }); setRequest(null); }} />;
  return <ForgotRequestStep initial={initial} smsEnabled={!!pub.data?.smsVerificationEnabled} onRequest={setRequest} />;
}

const RESET_CHANNELS: { value: PasswordResetChannel; label: string }[] = [
  { value: 'EMAIL', label: 'E-mail' },
  { value: 'SMS', label: 'SMS no celular cadastrado' },
];

async function requestReset(emailValue: string, channel: PasswordResetChannel): Promise<ResetRequest> {
  const result = await api.post<PasswordResetChallenge>('/auth/forgot-password', { email: emailValue, channel });
  return { ...result, email: emailValue };
}

function ForgotRequestStep({ initial, smsEnabled, onRequest }: { initial: { email: string; channel: PasswordResetChannel }; smsEnabled: boolean; onRequest: (value: ResetRequest) => void }) {
  const toast = useToast();
  const [channel, setChannel] = useState<PasswordResetChannel>(initial.channel);
  const { register, handleSubmit, formState } = useForm<{ email: string }>({ resolver: zodResolver(z.object({ email })), defaultValues: { email: initial.email } });
  return (
    <PublicLayout below={<Link to="/login">Voltar ao login</Link>}>
      <h1 data-slot="public-title" className={s.title}>Esqueceu sua senha?</h1>
      <form
        noValidate
        onSubmit={handleSubmit(async (v) => {
          try {
            onRequest(await requestReset(v.email, smsEnabled ? channel : 'EMAIL'));
          } catch (e) {
            toast.error(errorMessage(e));
          }
        })}
      >
        <FieldGroup className="gap-5">
          <p className={s.text}>{smsEnabled ? 'Informe o e-mail da sua conta e escolha onde quer receber o código para criar uma nova senha.' : 'Informe o e-mail da sua conta e enviaremos um código e um link para criar uma nova senha.'}</p>
          <FormField id="email" label="E-mail" error={formState.errors.email?.message}>
            {(control) => <Input type="email" autoComplete="email" {...control} {...register('email')} />}
          </FormField>
          {smsEnabled && (
            <FieldSet className="gap-3">
              <FieldLegend variant="label">Receber o código por</FieldLegend>
              <RadioGroup value={channel} onValueChange={(value) => setChannel(value as PasswordResetChannel)} className="flex flex-wrap gap-x-6 gap-y-3">
                {RESET_CHANNELS.map((option) => (
                  <Field key={option.value} orientation="horizontal" className="w-auto">
                    <RadioGroupItem id={`reset-channel-${option.value}`} value={option.value} disabled={formState.isSubmitting} />
                    <FieldLabel htmlFor={`reset-channel-${option.value}`} className="font-normal">{option.label}</FieldLabel>
                  </Field>
                ))}
              </RadioGroup>
            </FieldSet>
          )}
          <SubmitButton busy={formState.isSubmitting}>Enviar código</SubmitButton>
        </FieldGroup>
      </form>
    </PublicLayout>
  );
}

const resetCodeSchema = pwSchema.safeExtend({ code: z.string().regex(/^\d{6}$/, 'Informe o código de seis dígitos.') });

function ResetCodeStep({ request, smsEnabled, onRequest, onBack }: { request: ResetRequest; smsEnabled: boolean; onRequest: (value: ResetRequest) => void; onBack: () => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const sms = request.channel === 'SMS';
  const { wait, expired } = useCodeTimer(request.resendAt, request.expiresAt);
  const [resending, setResending] = useState(false);
  const [notice, setNotice] = useState('');
  const { register, control, handleSubmit, formState, setError, reset } = useForm<{ code: string; password: string; confirm: string }>({ resolver: zodResolver(resetCodeSchema), defaultValues: { code: '', password: '', confirm: '' } });
  const resend = async (channel: PasswordResetChannel) => {
    if (resending) return;
    setResending(true); setNotice('');
    try {
      onRequest(await requestReset(request.email, channel));
      reset({ code: '', password: '', confirm: '' });
      setNotice(channel === 'SMS' ? 'Pedimos um novo código por SMS.' : 'Pedimos um novo código por e-mail.');
    } catch (e) { toast.error(errorMessage(e)); }
    finally { setResending(false); }
  };
  return (
    <PublicLayout below={<Link to="/login">Voltar ao login</Link>}>
      <h1 data-slot="public-title" className={s.title}>{sms ? 'Confira seu celular' : 'Confira seu e-mail'}</h1>
      <p className={s.text}>
        {sms
          ? <>Se a conta de <strong className="break-all">{request.email}</strong> tiver celular confirmado, enviamos um código de seis dígitos por SMS. Se não receber em alguns minutos, peça o código por e-mail.</>
          : <>Se <strong className="break-all">{request.email}</strong> estiver cadastrado, enviamos um código de seis dígitos e um link para criar a nova senha. Verifique também a caixa de spam.</>}
      </p>
      <form
        noValidate
        onSubmit={handleSubmit(async (v) => {
          try {
            await api.post('/auth/reset-password/code', { token: request.token, code: v.code, password: v.password });
            toast.success('Senha redefinida. Entre com a nova senha.');
            navigate('/login');
          } catch (e) {
            if (e instanceof ApiError && e.code.startsWith('RESET_CODE_')) setError('code', { message: e.message }, { shouldFocus: true });
            else applyApiErrors(e, setError, toast);
          }
        })}
      >
        <FieldGroup className="gap-5">
          <Controller control={control} name="code" render={({ field, fieldState }) => (
            <FormField id="reset-code" label="Código" required error={fieldState.error?.message} hint={expired ? 'O código expirou. Peça um novo abaixo.' : sms ? 'O código é válido por 15 minutos.' : 'O código é válido por 1 hora.'}>
              {(controlProps) => <Input {...controlProps} ref={field.ref} name={field.name} onBlur={field.onBlur} inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="text-center text-xl tracking-widest" value={field.value} disabled={formState.isSubmitting} onChange={(event) => field.onChange(event.target.value.replace(/\D/g, ''))} />}
            </FormField>
          )} />
          <FormField id="password" label="Nova senha" required error={formState.errors.password?.message} hint="Mínimo de 6 caracteres.">
            {(controlProps) => <PasswordInput autoComplete="new-password" {...controlProps} {...register('password')} />}
          </FormField>
          <FormField id="confirm" label="Confirmar senha" required error={formState.errors.confirm?.message}>
            {(controlProps) => <PasswordInput autoComplete="new-password" {...controlProps} {...register('confirm')} />}
          </FormField>
          {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
          <SubmitButton busy={formState.isSubmitting}>Salvar nova senha</SubmitButton>
          {wait > 0 && <p className="text-center text-sm text-muted-foreground">Novo envio disponível em {wait}s.</p>}
          <div className="flex flex-wrap justify-center gap-2">
            <Button type="button" variant="ghost" disabled={resending || wait > 0} onClick={() => void resend(request.channel)}>Reenviar código</Button>
            {sms && <Button type="button" variant="ghost" disabled={resending} onClick={() => void resend('EMAIL')}>Receber por e-mail</Button>}
            <Button type="button" variant="ghost" disabled={resending} onClick={onBack}>{smsEnabled ? 'Corrigir e-mail ou forma de envio' : 'Corrigir e-mail'}</Button>
          </div>
        </FieldGroup>
      </form>
    </PublicLayout>
  );
}

export function ResetPasswordPage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { register, handleSubmit, formState, setError } = useForm<{ password: string; confirm: string }>({ resolver: zodResolver(pwSchema) });
  return (
    <PublicLayout below={<Link to="/login">Voltar ao login</Link>}>
      <h1 data-slot="public-title" className={s.title}>Criar nova senha</h1>
      <form
        noValidate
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
        <FieldGroup className="gap-5">
          <FormField id="password" label="Nova senha" error={formState.errors.password?.message} hint="Mínimo de 6 caracteres.">
            {(control) => <PasswordInput autoComplete="new-password" {...control} {...register('password')} />}
          </FormField>
          <FormField id="confirm" label="Confirmar senha" error={formState.errors.confirm?.message}>
            {(control) => <PasswordInput autoComplete="new-password" {...control} {...register('confirm')} />}
          </FormField>
          <SubmitButton busy={formState.isSubmitting}>Salvar senha</SubmitButton>
        </FieldGroup>
      </form>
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
      <PublicLayout below={<Link to="/login">Ir para o login</Link>}>
        <ErrorNotice>{info.error instanceof ApiError ? info.error.message : 'Convite inválido.'}</ErrorNotice>
      </PublicLayout>
    );
  return (
    <PublicLayout>
      <h1 data-slot="public-title" className={s.title}>Bem-vindo(a) ao {info.data!.tenantName}</h1>
      <p className={s.text}>
        {info.data!.requiresGoogle ? 'Esta conta usa o Google. Confirme sua identidade para aceitar o convite.' : info.data!.hasPassword ? 'Confirme sua senha do Orvya para aceitar o convite.' : 'Defina seu nome e uma senha para acessar o Orvya.'} Conta: <strong>{info.data!.email}</strong>
      </p>
      <GoogleErrorBanner />
      {pub.data?.googleLoginEnabled && (
        <>
          <GoogleButton purpose="INVITE" invite={token} label="Aceitar com Google" />
          {!info.data!.requiresGoogle && <OrDivider />}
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
          <FieldGroup className="gap-5">
            <FormField id="name" label="Nome" required error={formState.errors.name?.message}>
              {(control) => <Input {...control} {...register('name')} disabled={info.data!.hasPassword} />}
            </FormField>
            <FormField id="password" label="Senha" required error={formState.errors.password?.message}>
              {(control) => <PasswordInput autoComplete={info.data!.hasPassword ? 'current-password' : 'new-password'} {...control} {...register('password')} />}
            </FormField>
            {!info.data!.hasPassword && (
              <FormField id="confirm" label="Confirmar senha" required error={formState.errors.confirm?.message}>
                {(control) => <PasswordInput autoComplete="new-password" {...control} {...register('confirm')} />}
              </FormField>
            )}
            <SubmitButton busy={formState.isSubmitting}>Aceitar convite</SubmitButton>
          </FieldGroup>
        </form>
      )}
    </PublicLayout>
  );
}

export function SignupPage() {
  const [params] = useSearchParams();
  const pub = usePublicSettings();
  const [pending, setPending] = useState<SignupChallenge | null>(readSignupChallenge);
  const onPending = (value: SignupChallenge | null) => { saveSignupChallenge(value); setPending(value); };
  if (pub.data?.signupEnabled === false) return <PublicLayout><p className={s.text}>O cadastro de novos escritórios está indisponível no momento.</p><Link to="/login">Entrar</Link></PublicLayout>;
  if (pending) return <SignupVerificationStep pending={pending} onPending={onPending} />;
  const smsEnabled = !!pub.data?.smsVerificationEnabled;
  if (params.get('google') === '1') return <GoogleSignupPage notice={params.get('aviso') === 'sem-conta'} smsEnabled={smsEnabled} onPending={onPending} />;
  return <PasswordSignupPage googleEnabled={!!pub.data?.googleLoginEnabled} smsEnabled={smsEnabled} onPending={onPending} />;
}

const SIGNUP_LABEL = { officeName: 'Nome do escritório', name: 'Seu nome', email: 'E-mail', password: 'Senha' } as const;

/** Celular obrigatório no cadastro: com o SMS+ ligado, recebe o código que confirma a conta. */
function phoneHint(smsEnabled: boolean) {
  return smsEnabled ? 'Com DDD. Enviaremos por SMS o código que confirma seu cadastro.' : 'Com DDD. Usado para confirmar seu acesso e recuperar a senha por SMS.';
}

function SignupOffer() {
  const pub = usePublicSettings();
  if (pub.isPending) return <p className={s.text}>Consultando condições de cadastro…</p>;
  if (!pub.data) return <p className={s.text}>Não foi possível confirmar as condições de avaliação.</p>;
  const offer = pub.data.offer;
  return <p className={s.text}>{offer?.trialEnabled ? `Teste por ${offer.trialDays} dias, sem cartão. A contratação é feita por você em Plano de uso.` : 'Crie sua conta. Consulte os planos disponíveis para começar a usar.'}</p>;
}

function PasswordSignupPage({ googleEnabled, smsEnabled, onPending }: { googleEnabled: boolean; smsEnabled: boolean; onPending: (value: SignupChallenge) => void }) {
  const lock = useRef(false);
  const { register, control, handleSubmit, formState, setError } = useForm<z.input<typeof signupDetailsSchema>, unknown, z.output<typeof signupDetailsSchema>>({ resolver: zodResolver(signupDetailsSchema), defaultValues: { phone: '' } });
  const [error, setFailure] = useState('');
  return <PublicLayout below={<>Já tem conta? <Link to="/login">Entrar</Link></>}>
    <h1 data-slot="public-title" className={s.title}>Crie sua conta no Orvya</h1>
    <SignupOffer />
    <p className={s.text}>Etapa 1 de 2 · Seus dados</p>
    <GoogleErrorBanner />
    {googleEnabled && <><GoogleButton purpose="SIGNUP" label="Cadastrar com o Google" /><OrDivider /></>}
    <form noValidate onSubmit={event => {
      if (lock.current) { event.preventDefault(); return; }
      lock.current = true;
      void handleSubmit(async values => {
        setFailure('');
        try {
          const pending = await api.post<SignupChallenge>('/auth/signup', values);
          onPending(pending);
        } catch (error) { applyApiErrors(error, setError, { error: setFailure }); }
      })(event).finally(() => { lock.current = false; });
    }}>
      <FieldGroup className="gap-5">
        {(['name', 'email'] as const).map(field => <FormField key={field} id={field} label={SIGNUP_LABEL[field]} required error={formState.errors[field]?.message}>
          {controlProps => <Input type={field === 'email' ? 'email' : 'text'} autoComplete={field === 'email' ? 'email' : 'name'} disabled={formState.isSubmitting} {...controlProps} {...register(field)} />}
        </FormField>)}
        <Controller control={control} name="phone" render={({ field, fieldState }) => <FormField id="phone" label="Celular" required hint={phoneHint(smsEnabled)} error={fieldState.error?.message}>
          {controlProps => <PhoneInput {...controlProps} ref={field.ref} name={field.name} onBlur={field.onBlur} value={field.value} disabled={formState.isSubmitting} onChange={field.onChange} />}
        </FormField>} />
        <FormField id="password" label={SIGNUP_LABEL.password} required hint="Mínimo de 6 caracteres." error={formState.errors.password?.message}>
          {controlProps => <PasswordInput autoComplete="new-password" disabled={formState.isSubmitting} {...controlProps} {...register('password')} />}
        </FormField>
        {error && <ErrorNotice>{error}</ErrorNotice>}
        <SubmitButton busy={formState.isSubmitting}>Enviar código de confirmação</SubmitButton>
      </FieldGroup>
    </form>
  </PublicLayout>;
}

/** Identidade e e-mail confirmados pelo Google; com o SMS+ ligado, o escritório só nasce depois do código do SMS. */
function GoogleSignupPage({ notice, smsEnabled, onPending }: { notice: boolean; smsEnabled: boolean; onPending: (value: SignupChallenge) => void }) {
  const info = useQuery({ queryKey: ['google', 'signup'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ email: string; name: string }>('/auth/google/signup', undefined, { signal }), retry: false });
  const lock = useRef(false);
  const refresh = useRefreshMe();
  const navigate = useNavigate();
  const [error, setFailure] = useState('');
  const { register, control, handleSubmit, formState, setValue, setError } = useForm<z.input<typeof googleSignupDetailsSchema>, unknown, z.output<typeof googleSignupDetailsSchema>>({ resolver: zodResolver(googleSignupDetailsSchema), defaultValues: { name: '', phone: '' } });
  useEffect(() => { if (info.data?.name) setValue('name', info.data.name); }, [info.data?.name, setValue]);
  if (info.isLoading) return <LoadingPage />;
  if (info.error) return <PublicLayout below={<Link to="/signup">Voltar ao cadastro</Link>}><ErrorNotice>{errorMessage(info.error)}</ErrorNotice></PublicLayout>;
  return <PublicLayout below={<>Já tem conta? <Link to="/login">Entrar</Link></>}>
    <h1 data-slot="public-title" className={s.title}>Crie sua conta no Orvya</h1>
    <SignupOffer />
    {notice && <p className={s.text}>Crie seu escritório para continuar com esta conta Google.</p>}
    <p className={s.text}>E-mail confirmado pelo Google: <strong>{info.data?.email}</strong></p>
    <form noValidate onSubmit={event => {
      if (lock.current) { event.preventDefault(); return; }
      lock.current = true;
      void handleSubmit(async values => {
        setFailure('');
        try {
          const result = await api.post<{ redirectTo: string } | SignupChallenge>('/auth/google/signup', values);
          if ('token' in result) { onPending(result); return; }
          await refresh(); navigate(result.redirectTo, { replace: true });
        } catch (error) { applyApiErrors(error, setError, { error: setFailure }); }
      })(event).finally(() => { lock.current = false; });
    }}>
      <FieldGroup className="gap-5">
        <FormField id="name" label="Seu nome" required error={formState.errors.name?.message}>{controlProps => <Input autoComplete="name" disabled={formState.isSubmitting} {...controlProps} {...register('name')} />}</FormField>
        <Controller control={control} name="phone" render={({ field, fieldState }) => <FormField id="phone" label="Celular" required hint={phoneHint(smsEnabled)} error={fieldState.error?.message}>
          {controlProps => <PhoneInput {...controlProps} ref={field.ref} name={field.name} onBlur={field.onBlur} value={field.value} disabled={formState.isSubmitting} onChange={field.onChange} />}
        </FormField>} />
        {error && <ErrorNotice>{error}</ErrorNotice>}
        <SubmitButton busy={formState.isSubmitting}>{smsEnabled ? 'Enviar código de confirmação' : 'Criar conta e acessar'}</SubmitButton>
      </FieldGroup>
    </form>
  </PublicLayout>;
}
