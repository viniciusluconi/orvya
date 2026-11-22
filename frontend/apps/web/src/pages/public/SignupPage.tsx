import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { ArrowRight, LogIn } from '@orvya/ui/icons';
import { email as emailSchema, googleSignupDetailsSchema, hasOrigin, mobilePhoneSchema, signupDetailsSchema } from '@orvya/shared';
import { Banner, Button, CodeInput, Field, MaskedInput, masks, PageTitle, PasswordInput, PageLoading, TextInput } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { siteUrl } from '@/lib/siteLinks';
import { applyApiErrors } from '@/lib/forms';
import { useCodeTimer } from '@/lib/useCodeTimer';
import { GoogleButton, GoogleErrorBanner } from '@/components/GoogleSignIn';
import { ErrorCard } from '@/components/ErrorCard';
import { accountStyles as a, OrSeparator, StepCount } from './AccountLayout';
import { PublicLayout } from '@/layouts/PublicLayout';
import { readSignupChallenge, saveSignupChallenge, type SignupChallenge } from './SignupSteps';
import { trialLine, usePublicSettings, type PublicSettings } from './publicSettings';
import { EMPTY_HOW_HEARD, HowHeardField, howHeardAttribution, type HowHeardValue } from './HowHeard';
import { captureOrigin, currentOrigin } from '@/lib/origin';
import { rememberWelcomeOab, withWelcomeOab } from './welcomeOab';

/** Celular da própria pessoa (cadastro e correção): teclado de telefone, preenchimento automático e o exemplo com DDD. */
const ownPhone = { type: 'tel', autoComplete: 'tel-national', placeholder: '(45) 99999-9999' } as const;

/** Nome e celular já digitados: voltam preenchidos quando a pessoa retorna à etapa de dados. */
type Details = { name: string; phone: string };

/** Recusa de `POST /auth/signup` para o e-mail de uma conta que já existe (AuthService::SIGNUP_EXISTS). */
const existingAccount = (message: string) => message.startsWith('Este e-mail já possui cadastro');

const signInAside = <>Já tem uma conta? <Link to="/login">Entrar</Link></>;

/**
 * Cadastro público em três etapas: e-mail, dados e confirmação por código. O escritório só é criado depois do código certo (SMS com o SMS+ ligado;
 * senão, e-mail). O e-mail de uma conta existente leva ao "Bem-vindo(a) de volta!", com o login e a recuperação de senha.
 * Pelo Google, o e-mail já vem confirmado e o cadastro começa na etapa de dados.
 */
export function SignupPage() {
  // Origem do acesso (UTM, clique de anúncio, convênio): lida da URL na chegada e enviada no cadastro.
  captureOrigin();
  // OAB da busca pública do site: a janela de boas-vindas vem preenchida e importa logo depois do cadastro.
  useEffect(() => { rememberWelcomeOab(window.location.search); }, []);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const pub = usePublicSettings();
  const [pending, setPending] = useState<SignupChallenge | null>(readSignupChallenge);
  const [step, setStep] = useState<'email' | 'details' | 'existing'>('email');
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState('');
  const [details, setDetails] = useState<Details>({ name: '', phone: '' });
  const google = params.get('google') === '1';
  const smsEnabled = !!pub.data?.smsVerificationEnabled;
  const onPending = (value: SignupChallenge | null) => { saveSignupChallenge(value); setPending(value); };
  /** "Usar um endereço de e-mail diferente": descarta o cadastro em andamento e volta à etapa do e-mail. */
  const restart = () => {
    setDetails((current) => ({ name: current.name, phone: current.phone || pending?.phone || '' }));
    onPending(null);
    setEmail(''); setEmailError(''); setStep('email');
    if (google) navigate('/signup', { replace: true });
  };

  if (pub.data?.signupEnabled === false) return <SignupClosed />;
  if (pending) return <CodeStep pending={pending} onPending={onPending} onRestart={restart} />;
  if (google) {
    return <GoogleDetailsStep notice={params.get('aviso') === 'sem-conta'} smsEnabled={smsEnabled} offer={pub.data?.offer} onRestart={restart}
      onPending={(value, name) => { setDetails({ name, phone: value.phone ?? '' }); onPending(value); }} />;
  }
  if (step === 'existing') return <ExistingAccountStep email={email} onRestart={restart} />;
  if (step === 'details') {
    return <DetailsStep email={email} initial={details} smsEnabled={smsEnabled} offer={pub.data?.offer}
      onBack={(values) => { setDetails(values); setStep('email'); }}
      onPending={(value, values) => { setDetails(values); onPending(value); }}
      onEmailRejected={(message, values) => {
        setDetails(values);
        if (existingAccount(message)) setStep('existing');
        else { setEmailError(message); setStep('email'); }
      }} />;
  }
  return <EmailStep initial={email} rejected={emailError} settings={pub} onNext={(value) => { setEmail(value); setEmailError(''); setStep('details'); }} />;
}

/** Título e linha da oferta da etapa do e-mail; sem teste grátis, nada de "grátis" nem "sem cartão". */
function signupOffer(settings: { isPending: boolean; data?: PublicSettings }) {
  const trial = trialLine(settings.data?.offer);
  if (trial) return { title: 'Experimente o Orvya gratuitamente', text: `${trial}.` };
  if (settings.isPending) return { title: 'Crie sua conta no Orvya', text: 'Consultando condições de cadastro…' };
  if (!settings.data) return { title: 'Crie sua conta no Orvya', text: 'Não foi possível confirmar as condições de avaliação.' };
  return { title: 'Crie sua conta no Orvya', text: 'Consulte os planos disponíveis para começar a usar.' };
}

/** Celular obrigatório no cadastro: com o SMS+ ligado, recebe o código que confirma a conta. */
function phoneHint(smsEnabled: boolean) {
  return smsEnabled ? 'Com DDD. Enviaremos por SMS o código que confirma seu cadastro.' : 'Com DDD. Usado para confirmar seu acesso e recuperar a senha por SMS.';
}

/** 1/3: só o e-mail (ou o Google). A validação é local; a API confere o e-mail ao receber os dados da etapa 2. */
function EmailStep({ initial, rejected, settings, onNext }: { initial: string; rejected: string; settings: { isPending: boolean; data?: PublicSettings }; onNext: (email: string) => void }) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState(rejected);
  const input = useRef<HTMLInputElement>(null);
  const offer = signupOffer(settings);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = emailSchema.safeParse(value);
    if (!parsed.success) { setError(value.trim() ? 'Informe um e-mail válido.' : 'Informe seu e-mail.'); input.current?.focus(); return; }
    onNext(parsed.data);
  };
  return (
    <PublicLayout accountLink={signInAside}>
      <div className="flex flex-col gap-3 text-center">
        <PageTitle display>{offer.title}</PageTitle>
        <p className="m-0 text-base font-medium">{offer.text}</p>
      </div>
      <GoogleErrorBanner />
      <form noValidate onSubmit={submit} aria-label="Começar o cadastro" className="flex flex-col gap-5">
        <Field htmlFor="signup-email" label="E-mail" required error={error}>
          <TextInput id="signup-email" ref={input} type="email" autoComplete="email" autoFocus placeholder="nome@exemplo.com.br" value={value} onChange={(event) => { setValue(event.target.value); setError(''); }} />
        </Field>
        <Button type="submit" size="lg" block>Começar agora</Button>
      </form>
      {settings.data?.googleLoginEnabled && <>
        <OrSeparator />
        <GoogleButton purpose="SIGNUP" label="Cadastrar com o Google" />
      </>}
      <p className={a.legal}>Ao continuar, você concorda com os <a href={siteUrl('/termos')} target="_blank" rel="noreferrer">Termos de Uso</a> e a <a href={siteUrl('/privacidade')} target="_blank" rel="noreferrer">Política de Privacidade</a> do Orvya.</p>
    </PublicLayout>
  );
}

/** E-mail de uma conta existente: entrar, recuperar a senha ou usar outro e-mail. */
function ExistingAccountStep({ email, onRestart }: { email: string; onRestart: () => void }) {
  return (
    <PublicLayout accountLink={signInAside}>
      <div className="flex flex-col gap-3 text-center">
        <PageTitle display>Bem-vindo(a) de volta!</PageTitle>
        <p className={a.lead}>Você já tem uma conta com <strong className="break-words text-foreground">{email}</strong>. Entre para continuar.</p>
      </div>
      <div className="flex flex-col gap-3">
        <Button asChild size="lg" block><Link to="/login" state={{ email }}><LogIn />Continuar para o login</Link></Button>
        <Button asChild size="lg" variant="outline" block><Link to="/forgot-password" state={{ email }}>Esqueci minha senha</Link></Button>
      </div>
      <Button variant="link" className={cn(a.textAction, 'self-center')} onClick={onRestart}>Usar um endereço de e-mail diferente</Button>
    </PublicLayout>
  );
}

const detailsSchema = signupDetailsSchema.omit({ email: true, officeName: true });

function OfferNote({ offer }: { offer?: PublicSettings['offer'] }) {
  if (!offer) return null;
  return <p className={a.note}>{trialLine(offer) ?? 'Você escolhe o plano quando quiser, em Plano de uso'}.</p>;
}

/** 2/3: nome, celular e senha; "Próximo" cria o pré-cadastro e envia o código. */
function DetailsStep({ email, initial, smsEnabled, offer, onBack, onPending, onEmailRejected }: {
  email: string;
  initial: Details;
  smsEnabled: boolean;
  offer?: PublicSettings['offer'];
  onBack: (values: Details) => void;
  onPending: (value: SignupChallenge, values: Details) => void;
  onEmailRejected: (message: string, values: Details) => void;
}) {
  const lock = useRef(false);
  const [failure, setFailure] = useState('');
  const [howHeard, setHowHeard] = useState<HowHeardValue>(EMPTY_HOW_HEARD);
  const [howHeardError, setHowHeardError] = useState('');
  const { register, control, handleSubmit, formState, setError, getValues } = useForm<z.input<typeof detailsSchema>, unknown, z.output<typeof detailsSchema>>({
    resolver: zodResolver(detailsSchema), defaultValues: { name: initial.name, phone: initial.phone, password: '' },
  });
  const typed = (): Details => ({ name: getValues('name') ?? '', phone: getValues('phone') ?? '' });
  return (
    <PublicLayout accountLink={signInAside}>
      <StepCount current={2} total={3} />
      <div className="flex flex-col gap-2">
        <PageTitle display id="signup-title">Vamos começar!</PageTitle>
        <p className={a.lead}>Vamos começar pelo básico. Insira suas informações abaixo.</p>
      </div>
      <form noValidate className="flex flex-col gap-5" onSubmit={(event) => {
        if (lock.current) { event.preventDefault(); return; }
        lock.current = true;
        void handleSubmit(async (values) => {
          setFailure('');
          try {
            if (howHeard.source === 'OTHER' && howHeard.other.trim().length < 2) { setHowHeardError('Conte como conheceu o Orvya.'); return; }
            setHowHeardError('');
            const origin = currentOrigin();
            const pending = await api.post<SignupChallenge>('/auth/signup', { ...values, email, attribution: howHeardAttribution(howHeard), ...(hasOrigin(origin) ? { origin } : {}) });
            onPending(pending, { name: values.name, phone: values.phone });
          } catch (error) {
            const rejected = error instanceof ApiError && error.code === 'VALIDATION_ERROR' ? error.fieldErrors.email : undefined;
            if (rejected) { onEmailRejected(rejected, typed()); return; }
            applyApiErrors(error, setError, { error: setFailure });
          }
        })(event).finally(() => { lock.current = false; });
      }}>
        <Field htmlFor="name" label="Seu nome" required error={formState.errors.name?.message}>
          <TextInput id="name" autoComplete="name" autoFocus disabled={formState.isSubmitting} {...register('name')} />
        </Field>
        <Controller control={control} name="phone" render={({ field, fieldState }) => (
          <Field htmlFor="phone" label="Celular" required hint={phoneHint(smsEnabled)} error={fieldState.error?.message}>
            <MaskedInput id="phone" mask="phone" {...ownPhone} ref={field.ref} name={field.name} onBlur={field.onBlur} value={field.value ?? ''} disabled={formState.isSubmitting} onChange={field.onChange} />
          </Field>
        )} />
        <Field htmlFor="password" label="Crie uma senha" required hint="Mínimo de 6 caracteres." error={formState.errors.password?.message}>
          <PasswordInput id="password" autoComplete="new-password" disabled={formState.isSubmitting} {...register('password')} />
        </Field>
        <HowHeardField value={howHeard} onChange={(value) => { setHowHeard(value); setHowHeardError(''); }} disabled={formState.isSubmitting} error={howHeardError} />
        {failure && <Banner tone="danger">{failure}</Banner>}
        <Button type="submit" size="lg" block loading={formState.isSubmitting} iconRight={<ArrowRight />}>Próximo</Button>
      </form>
      <OfferNote offer={offer} />
      <p className={a.note}>E-mail da conta: <strong className="break-words text-foreground">{email}</strong></p>
      <div className="mt-auto">
        <Button variant="link" className={a.textAction} disabled={formState.isSubmitting} onClick={() => onBack(typed())}>Usar um endereço de e-mail diferente</Button>
      </div>
    </PublicLayout>
  );
}

/** 3/3: código de seis dígitos; corrigir o celular (ou o e-mail) reenvia o código no mesmo cadastro. */
function CodeStep({ pending, onPending, onRestart }: { pending: SignupChallenge; onPending: (value: SignupChallenge | null) => void; onRestart: () => void }) {
  const navigate = useNavigate();
  const refresh = useRefreshMe();
  const sms = pending.channel === 'SMS';
  const [code, setCode] = useState('');
  const [email, setEmail] = useState(pending.email);
  const [phone, setPhone] = useState(pending.phone ?? '');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const { wait, expired } = useCodeTimer(pending.resendAt, pending.expiresAt);
  const resend = async (correct = false) => {
    if (lock.current) return;
    let correction: { email: string } | { phone: string } | null = null;
    if (correct && sms) {
      const parsed = mobilePhoneSchema.safeParse(phone);
      if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Informe um celular válido.'); return; }
      correction = { phone: parsed.data };
    } else if (correct) {
      if (!emailSchema.safeParse(email).success) { setError('Informe um e-mail válido.'); return; }
      correction = { email };
    }
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try {
      const value = await api.post<SignupChallenge>('/auth/signup/resend', { token: pending.token, ...(correction ?? {}) });
      onPending(value); setEmail(value.email); setPhone(value.phone ?? ''); setEditing(false); setCode('');
      setNotice(value.channel === 'SMS' ? 'Enviamos um novo código por SMS.' : 'Enviamos um novo código. Verifique também a caixa de spam.');
    } catch (e) { setError(errorMessage(e)); }
    finally { lock.current = false; setBusy(false); }
  };
  const confirm = async (event: FormEvent) => {
    event.preventDefault();
    if (lock.current) return;
    if (editing) { await resend(true); return; }
    if (!/^\d{6}$/.test(code)) { setError('Informe o código de seis dígitos.'); return; }
    lock.current = true; setBusy(true); setError('');
    try {
      const result = await api.post<{ redirectTo: string }>('/auth/signup/verify', { token: pending.token, code });
      saveSignupChallenge(null);
      await refresh();
      navigate(withWelcomeOab(result.redirectTo), { replace: true });
    } catch (e) { setError(errorMessage(e)); }
    finally { lock.current = false; setBusy(false); }
  };
  const destination = sms ? masks.phone(pending.phone ?? '') : pending.email;
  return (
    <PublicLayout accountLink={signInAside}>
      <StepCount current={3} total={3} />
      <div className="flex flex-col gap-2">
        <PageTitle display id="signup-title">{sms ? 'Confirme seu celular' : 'Confirme seu e-mail'}</PageTitle>
        <p className={a.lead}>Enviamos um código de 6 dígitos {sms ? 'por SMS ' : ''}para <strong className="break-words text-foreground tabular-nums">{destination}</strong>. Digite-o para liberar o acesso ao Orvya.{!sms && ' Confira também a caixa de spam.'}</p>
      </div>
      <form noValidate className="flex flex-col gap-5" onSubmit={confirm}>
        {editing ? (sms
          ? <Field htmlFor="signup-phone" label="Celular correto" required><MaskedInput id="signup-phone" mask="phone" {...ownPhone} autoFocus value={phone} disabled={busy} onChange={setPhone} /></Field>
          : <Field htmlFor="signup-email" label="E-mail correto" required>
            <TextInput id="signup-email" type="email" autoComplete="email" autoFocus value={email} disabled={busy} onChange={(event) => setEmail(event.target.value)} />
          </Field>)
          : <CodeInput id="signup-code" autoFocus hint={expired ? 'O código expirou. Solicite um novo abaixo.' : 'O código vale por 15 minutos.'} value={code} disabled={busy} onChange={(value) => { setCode(value); setError(''); }} />}
        {error && <p role="alert" className="m-0 text-sm text-destructive">{error}</p>}
        {notice && <p role="status" className="m-0 text-sm text-muted-foreground">{notice}</p>}
        <Button type="submit" size="lg" block loading={busy} disabled={editing ? wait > 0 : expired}>{editing ? 'Salvar e reenviar código' : 'Confirmar e acessar'}</Button>
        {wait > 0 && <p className={a.note}>Novo envio disponível em {wait}s.</p>}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <Button variant="link" className={a.textAction} disabled={busy || wait > 0} onClick={() => void resend()}>Reenviar código</Button>
          <Button variant="link" className={a.textAction} disabled={busy} onClick={() => { setEditing(!editing); setError(''); }}>{editing ? 'Voltar ao código' : sms ? 'Alterar celular' : 'Corrigir e-mail'}</Button>
        </div>
      </form>
      <div className="mt-auto">
        <Button variant="link" className={a.textAction} disabled={busy} onClick={onRestart}>Usar um endereço de e-mail diferente</Button>
      </div>
    </PublicLayout>
  );
}

/** Identidade e e-mail confirmados pelo Google: o cadastro começa nos dados; com o SMS+ ligado, segue para o código. */
function GoogleDetailsStep({ notice, smsEnabled, offer, onPending, onRestart }: {
  notice: boolean;
  smsEnabled: boolean;
  offer?: PublicSettings['offer'];
  onPending: (value: SignupChallenge, name: string) => void;
  onRestart: () => void;
}) {
  const info = useQuery({ queryKey: ['google', 'signup'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ email: string; name: string }>('/auth/google/signup', undefined, { signal }), retry: false });
  const lock = useRef(false);
  const refresh = useRefreshMe();
  const navigate = useNavigate();
  const [failure, setFailure] = useState('');
  const [howHeard, setHowHeard] = useState<HowHeardValue>(EMPTY_HOW_HEARD);
  const [howHeardError, setHowHeardError] = useState('');
  const { register, control, handleSubmit, formState, setValue, setError } = useForm<z.input<typeof googleSignupDetailsSchema>, unknown, z.output<typeof googleSignupDetailsSchema>>({
    resolver: zodResolver(googleSignupDetailsSchema), defaultValues: { name: '', phone: '' },
  });
  useEffect(() => { if (info.data?.name) setValue('name', info.data.name); }, [info.data?.name, setValue]);
  if (info.isLoading) return <PublicLayout><PageLoading /></PublicLayout>;
  if (info.error) {
    return (
      // O estado de erro único do design system, com o motivo e a referência para o suporte.
      <PublicLayout accountLink={signInAside}>
        <ErrorCard title="Não foi possível continuar o cadastro com o Google." error={info.error} />
        <Button asChild size="lg" variant="outline" block><Link to="/signup">Voltar ao cadastro</Link></Button>
      </PublicLayout>
    );
  }
  return (
    <PublicLayout accountLink={signInAside}>
      <StepCount current={2} total={smsEnabled ? 3 : 2} />
      <div className="flex flex-col gap-2">
        <PageTitle display id="signup-title">Vamos começar!</PageTitle>
        <p className={a.lead}>{notice ? 'Crie seu escritório para continuar com esta conta Google.' : 'Confira seu nome e informe o celular para criar sua conta.'}</p>
      </div>
      <form noValidate className="flex flex-col gap-5" onSubmit={(event) => {
        if (lock.current) { event.preventDefault(); return; }
        lock.current = true;
        void handleSubmit(async (values) => {
          setFailure('');
          try {
            if (howHeard.source === 'OTHER' && howHeard.other.trim().length < 2) { setHowHeardError('Conte como conheceu o Orvya.'); return; }
            setHowHeardError('');
            // A origem guardada no servidor na ida ao Google vale mais; esta cobre o popup e o One Tap.
            const origin = currentOrigin();
            const result = await api.post<{ redirectTo: string } | SignupChallenge>('/auth/google/signup', { ...values, attribution: howHeardAttribution(howHeard), ...(hasOrigin(origin) ? { origin } : {}) });
            if ('token' in result) { onPending(result, values.name); return; }
            await refresh(); navigate(withWelcomeOab(result.redirectTo), { replace: true });
          } catch (error) { applyApiErrors(error, setError, { error: setFailure }); }
        })(event).finally(() => { lock.current = false; });
      }}>
        <Field htmlFor="name" label="Seu nome" required error={formState.errors.name?.message}>
          <TextInput id="name" autoComplete="name" disabled={formState.isSubmitting} {...register('name')} />
        </Field>
        <Controller control={control} name="phone" render={({ field, fieldState }) => (
          <Field htmlFor="phone" label="Celular" required hint={phoneHint(smsEnabled)} error={fieldState.error?.message}>
            <MaskedInput id="phone" mask="phone" {...ownPhone} ref={field.ref} name={field.name} onBlur={field.onBlur} value={field.value ?? ''} disabled={formState.isSubmitting} onChange={field.onChange} />
          </Field>
        )} />
        <HowHeardField value={howHeard} onChange={(value) => { setHowHeard(value); setHowHeardError(''); }} disabled={formState.isSubmitting} error={howHeardError} />
        {failure && <Banner tone="danger">{failure}</Banner>}
        <Button type="submit" size="lg" block loading={formState.isSubmitting} iconRight={smsEnabled ? <ArrowRight /> : undefined}>{smsEnabled ? 'Próximo' : 'Criar conta e acessar'}</Button>
      </form>
      <OfferNote offer={offer} />
      <p className={a.note}>E-mail confirmado pelo Google: <strong className="break-words text-foreground">{info.data?.email}</strong></p>
      <div className="mt-auto">
        <Button variant="link" className={a.textAction} disabled={formState.isSubmitting} onClick={onRestart}>Usar um endereço de e-mail diferente</Button>
      </div>
    </PublicLayout>
  );
}

/** Cadastro desligado no Super Admin. */
function SignupClosed() {
  return (
    <PublicLayout accountLink={signInAside}>
      <PageTitle display className="text-center">Crie sua conta no Orvya</PageTitle>
      <Banner tone="warning">O cadastro de novos escritórios está indisponível no momento. Tente de novo mais tarde ou fale com o suporte.</Banner>
      <Button asChild size="lg" variant="outline" block><Link to="/login">Entrar</Link></Button>
    </PublicLayout>
  );
}
