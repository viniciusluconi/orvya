import { acquisitionStage, prepareAcquisition, trackConversions } from '../../../../../packages/ui/acquisition/browser.mjs';
import { rememberPlanIntent } from '@/lib/planIntent';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { CircleAlertIcon } from '@orvya/ui/icons';
import { email, signupDetailsSchema, googleSignupDetailsSchema, userGenderSchema, type UserGender } from '@orvya/shared';
import { PasswordInput, useToast } from '@orvya/ui';
import { Alert, AlertDescription } from '@orvya/ui/shadcn/alert';
import { Button } from '@orvya/ui/shadcn/button';
import { FieldGroup } from '@orvya/ui/shadcn/field';
import { Input } from '@orvya/ui/shadcn/input';
import { Spinner } from '@orvya/ui/shadcn/spinner';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { applyApiErrors } from '@/lib/forms';
import { publicStyles as s, PublicLayout } from '@/layouts/PublicLayout';
import { GoogleButton, GoogleErrorBanner, OrDivider } from '@/components/GoogleSignIn';
import { FormField } from './formParts';
import { GenderField } from '@/components/GenderField';
import { EmailVerificationStep, readSignupChallenge, saveSignupChallenge, type SignupChallenge } from './SignupSteps';

type PublicSettings = { signupEnabled: boolean; googleLoginEnabled?: boolean; offer?: { trialEnabled: boolean; trialDays: number } };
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

export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const toast = useToast();
  const { register, handleSubmit, formState } = useForm<{ email: string }>({ resolver: zodResolver(z.object({ email })) });
  return (
    <PublicLayout below={<Link to="/login">Voltar ao login</Link>}>
      <h1 data-slot="public-title" className={s.title}>Esqueceu sua senha?</h1>
      {sent ? (
        <p className={s.text}>Se o e-mail estiver cadastrado, você receberá um link para redefinir a senha em instantes. Verifique também a caixa de spam.</p>
      ) : (
        <form
          noValidate
          onSubmit={handleSubmit(async (v) => {
            try {
              await api.post('/auth/forgot-password', v);
              setSent(true);
            } catch (e) {
              toast.error(errorMessage(e));
            }
          })}
        >
          <FieldGroup className="gap-5">
            <p className={s.text}>Informe seu e-mail e enviaremos um link para criar uma nova senha.</p>
            <FormField id="email" label="E-mail" error={formState.errors.email?.message}>
              {(control) => <Input type="email" {...control} {...register('email')} />}
            </FormField>
            <SubmitButton busy={formState.isSubmitting}>Enviar link</SubmitButton>
          </FieldGroup>
        </form>
      )}
    </PublicLayout>
  );
}

const pwSchema = z.object({ password: z.string().min(6, 'A senha deve ter pelo menos 6 caracteres.'), confirm: z.string() }).refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'As senhas não conferem.' });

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
  const info = useQuery({ queryKey: ['invite', token], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ email: string; name: string; gender: UserGender | null; tenantName: string; hasPassword: boolean; requiresGoogle: boolean }>(`/auth/invite/${token}`, undefined, { signal }), retry: false });
  const schema = info.data?.hasPassword ? z.object({ name: z.string().min(2), gender: userGenderSchema, password: z.string().min(1, 'Informe sua senha'), confirm: z.string().optional() }) : pwSchema.safeExtend({ name: z.string().trim().min(2, 'Informe seu nome.'), gender: userGenderSchema });
  const { register, handleSubmit, formState, setError, watch, setValue } = useForm<{ name: string; gender?: UserGender; password: string; confirm?: string }>({ resolver: zodResolver(schema as never), values: { name: info.data?.name ?? '', gender: info.data?.gender ?? undefined, password: '', confirm: '' } });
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
      <div className="mb-5"><GenderField value={watch('gender')} onChange={(gender) => setValue('gender', gender, { shouldValidate: true, shouldDirty: true })} error={formState.errors.gender?.message} /></div>
      {pub.data?.googleLoginEnabled && (
        <>
          <GoogleButton purpose="INVITE" invite={token} gender={watch('gender')} disabled={!watch('gender')} label="Aceitar com Google" />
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
              const r = await api.post<{ redirectTo: string }>('/auth/accept-invite', { token, name: v.name, password: v.password, gender: v.gender });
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
  useEffect(() => rememberPlanIntent(params), [params]);
  const pub = usePublicSettings();
  const [pending, setPending] = useState<SignupChallenge | null>(readSignupChallenge);
  const onPending = (value: SignupChallenge | null) => { saveSignupChallenge(value); setPending(value); };
  if (pub.data?.signupEnabled === false) return <PublicLayout><p className={s.text}>O cadastro de novos escritórios está indisponível no momento.</p><Link to="/login">Entrar</Link></PublicLayout>;
  if (pending) return <EmailVerificationStep pending={pending} onPending={onPending} />;
  if (params.get('google') === '1') return <GoogleSignupPage notice={params.get('aviso') === 'sem-conta'} onPending={onPending} />;
  return <PasswordSignupPage googleEnabled={!!pub.data?.googleLoginEnabled} onPending={onPending} />;
}

const SIGNUP_LABEL = { officeName: 'Nome do escritório', name: 'Seu nome', email: 'E-mail', password: 'Senha' } as const;

function SignupOffer() {
  const pub = usePublicSettings();
  if (pub.isPending) return <p className={s.text}>Consultando condições de cadastro…</p>;
  if (!pub.data) return <p className={s.text}>Não foi possível confirmar as condições de avaliação.</p>;
  const offer = pub.data.offer;
  return <p className={s.text}>{offer?.trialEnabled ? `Teste por ${offer.trialDays} dias, sem cartão. A contratação é feita por você em Plano de uso.` : 'Crie sua conta. Consulte os planos disponíveis para começar a usar.'}</p>;
}

function PasswordSignupPage({ googleEnabled, onPending }: { googleEnabled: boolean; onPending: (value: SignupChallenge) => void }) {
  const lock = useRef(false);
  const { register, handleSubmit, formState, setError } = useForm<z.infer<typeof signupDetailsSchema>>({ resolver: zodResolver(signupDetailsSchema) });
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
        await prepareAcquisition();
        void acquisitionStage('DETAILS_VALID');
        try {
          const pending = await api.post<SignupChallenge>('/auth/signup', values);
          void acquisitionStage('CODE_SENT'); onPending(pending);
        } catch (error) { applyApiErrors(error, setError, { error: setFailure }); void acquisitionStage('SUBMIT_ERROR'); }
      })(event).finally(() => { lock.current = false; });
    }}>
      <FieldGroup className="gap-5">
        {(['name', 'email', 'password'] as const).map(field => <FormField key={field} id={field} label={SIGNUP_LABEL[field]} required hint={field === 'password' ? 'Mínimo de 6 caracteres.' : undefined} error={formState.errors[field]?.message}>
          {control => field === 'password' ? <PasswordInput autoComplete="new-password" disabled={formState.isSubmitting} {...control} {...register(field)} /> : <Input type={field === 'email' ? 'email' : 'text'} autoComplete={field === 'email' ? 'email' : 'name'} disabled={formState.isSubmitting} {...control} {...register(field)} />}
        </FormField>)}
        {error && <ErrorNotice>{error}</ErrorNotice>}
        <SubmitButton busy={formState.isSubmitting}>Enviar código de confirmação</SubmitButton>
      </FieldGroup>
    </form>
  </PublicLayout>;
}

/** Identity and verified email come from the protected Google state. */
function GoogleSignupPage({ notice }: { notice: boolean; onPending: (value: SignupChallenge) => void }) {
  const info = useQuery({ queryKey: ['google', 'signup'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ email: string; name: string }>('/auth/google/signup', undefined, { signal }), retry: false });
  const lock = useRef(false);
  const refresh = useRefreshMe();
  const navigate = useNavigate();
  const [error, setFailure] = useState('');
  const { register, handleSubmit, formState, setValue, setError } = useForm<z.infer<typeof googleSignupDetailsSchema>>({ resolver: zodResolver(googleSignupDetailsSchema), defaultValues: { name: '' } });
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
        setFailure(''); await prepareAcquisition();
        try {
          const result = await api.post<{ redirectTo: string; conversions: { event_name: string; event_id: string }[] }>('/auth/google/signup', values);
          trackConversions(result.conversions);
          await refresh(); navigate(result.redirectTo, { replace: true });
        } catch (error) { applyApiErrors(error, setError, { error: setFailure }); void acquisitionStage('SUBMIT_ERROR'); }
      })(event).finally(() => { lock.current = false; });
    }}>
      <FieldGroup className="gap-5">
        <FormField id="name" label="Seu nome" required error={formState.errors.name?.message}>{control => <Input autoComplete="name" disabled={formState.isSubmitting} {...control} {...register('name')} />}</FormField>
        {error && <ErrorNotice>{error}</ErrorNotice>}
        <SubmitButton busy={formState.isSubmitting}>Criar conta e acessar</SubmitButton>
      </FieldGroup>
    </form>
  </PublicLayout>;
}
