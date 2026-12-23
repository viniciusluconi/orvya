import {
  forwardRef,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type FormEvent,
  type SetStateAction,
} from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  email as emailSchema,
  hasOrigin,
  mobilePhoneDigits,
  mobilePhoneSchema,
  SIGNUP_PROCESS_VOLUME_LABELS,
  type SignupProcessVolume,
} from '@orvya/shared';
import { Banner, Button, CodeInput, Field, MaskedInput, PasswordInput, Spinner, TextInput } from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { captureOrigin, currentOrigin } from '@/lib/origin';
import { siteUrl } from '@/lib/siteLinks';
import { useCodeTimer } from '@/lib/useCodeTimer';
import { GoogleButton, GoogleErrorBanner } from '@/components/GoogleSignIn';
import { AppleSignupButton } from '@/components/AppleSignInButton';
import { ErrorCard } from '@/components/ErrorCard';
import { Turnstile } from '@/components/Turnstile';
import {
  AccessActions,
  AccessCard,
  AccessHeaderLink,
  AccessHeading,
  AccessOr,
  AccessPage,
  ChoiceList,
  PasswordTips,
  ProcessingOverlay,
} from './AccessFrame';
import {
  freeTrial,
  keepSiteOab,
  loadPendingSignup,
  storePendingSignup,
  useAccessSettings,
  welcomePath,
  type AccessSettings,
  type PendingSignup,
} from './accessData';
import { useAccessPreview, type AccessPreviewScreen } from './accessPreview';

type Offer = AccessSettings['offer'];
/** O que a pessoa já respondeu: volta preenchido quando ela anda para trás ou recomeça com outro e-mail. */
type Draft = {
  name: string;
  email: string;
  volume: SignupProcessVolume | '';
  phone: string;
  password: string;
};
type Problems = Partial<Record<'name' | 'email' | 'phone' | 'password' | 'turnstile' | 'form', string>>;

const EMPTY_DRAFT: Draft = {
  name: '',
  email: '',
  volume: '',
  phone: '',
  password: '',
};
const VOLUME_OPTIONS = (Object.keys(SIGNUP_PROCESS_VOLUME_LABELS) as SignupProcessVolume[]).map((value) => ({
  value,
  label: SIGNUP_PROCESS_VOLUME_LABELS[value],
}));
/** Recusa do e-mail de uma conta que já existe (AuthService::SIGNUP_EXISTS). */
const existingAccount = (message?: string) => !!message?.startsWith('Este e-mail já possui cadastro');
/**
 * Celular do cadastro, opcional: só vai quando a pessoa digitou algo. A chave é omitida (nunca '' nem null), porque o
 * schema da API valida o formato de quem envia o campo.
 */
const phonePayload = (phone: string) => {
  const digits = mobilePhoneDigits(phone);
  return digits ? { phone: digits } : {};
};
/** Confere o celular só quando preenchido; devolve a mensagem do schema ou nada. */
const phoneProblem = (phone: string) => {
  if (!mobilePhoneDigits(phone)) return undefined;
  const parsed = mobilePhoneSchema.safeParse(phone);
  return parsed.success ? undefined : (parsed.error.issues[0]?.message ?? 'Informe um celular válido.');
};

/** "Entrar" no canto direito do topo, em todas as etapas do cadastro (modelo do Cloudflare, 17/12/2026). */
const signInHeader = <AccessHeaderLink to="/login">Entrar</AccessHeaderLink>;

const signInAside = (
  <>
    Já tem uma conta? <Link to="/login">Entrar</Link>
  </>
);

/**
 * Criar conta: nome e e-mail (com o celular opcional), o tamanho da carteira de processos (um clique) e a senha, com a
 * barra de andamento no topo do cartão. Ao enviar, um aguarde cobre a tela; o escritório só é criado depois do código
 * enviado por e-mail, e a pessoa segue para a configuração inicial (`/boas-vindas`). Pelo Google e pela Apple, o e-mail
 * já vem confirmado: nome (com o celular opcional) e carteira, sem senha nem código.
 */
export function SignupPage() {
  // Origem do acesso (UTM, clique de anúncio, convênio), lida da URL na chegada e enviada no cadastro.
  captureOrigin();
  const [params] = useSearchParams();
  // OAB da busca pública do site: preenche a etapa de processos da configuração inicial.
  useEffect(() => {
    keepSiteOab(params.toString());
  }, [params]);
  const settings = useAccessSettings();
  const [pending, setPending] = useState<PendingSignup | null>(loadPendingSignup);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const updatePending = (value: PendingSignup | null) => {
    storePendingSignup(value);
    setPending(value);
  };

  if (settings.data?.signupEnabled === false) return <SignupClosed />;
  if (pending) {
    return (
      <ConfirmEmailStep
        pending={pending}
        onPending={updatePending}
        onRestart={() => {
          setDraft((current) => ({
            ...current,
            email: '',
            password: '',
            phone: current.phone || pending.phone || '',
          }));
          updatePending(null);
        }}
      />
    );
  }
  if (params.get('google') === '1')
    return (
      <ProviderSignup
        provider="google"
        offer={settings.data?.offer}
        notice={params.get('aviso') === 'sem-conta'}
      />
    );
  if (params.get('apple') === '1')
    return <ProviderSignup provider="apple" offer={settings.data?.offer} notice={false} />;
  return <EmailSignup settings={settings.data} draft={draft} setDraft={setDraft} onPending={updatePending} />;
}

/** Linha da oferta abaixo do título da primeira etapa; sem teste grátis, nada de "grátis" nem "sem cartão". */
function offerLine(offer: Offer) {
  if (offer?.trialEnabled)
    return offer.cardRequiredForTrial
      ? `São ${offer.trialDays} dias grátis para conhecer tudo.`
      : `São ${offer.trialDays} dias grátis para conhecer tudo, sem informar cartão de crédito.`;
  return 'Crie sua conta e escolha o plano quando quiser.';
}

/** Lembrete em negrito acima do aviso legal, só quando o teste não pede cartão. */
function TrialNote({ offer }: { offer: Offer }) {
  return freeTrial(offer) ? (
    <p className="access-note">Acabou o teste? Nada é cobrado sem você escolher um plano.</p>
  ) : null;
}

/**
 * Aviso legal da etapa que cria a conta: os Termos e a Política.
 */
function SignupConsent({ action }: { action: string }) {
  return (
    <p className="access-legal">
      {action}, você aceita os{' '}
      <a href={siteUrl('/termos')} target="_blank" rel="noreferrer">
        Termos de Uso
      </a>{' '}
      e a{' '}
      <a href={siteUrl('/privacidade')} target="_blank" rel="noreferrer">
        Política de Privacidade
      </a>{' '}
      do Orvya.
    </p>
  );
}

function EmailSignup({
  settings,
  draft,
  setDraft,
  onPending,
}: {
  settings?: AccessSettings;
  draft: Draft;
  setDraft: Dispatch<SetStateAction<Draft>>;
  onPending: (value: PendingSignup) => void;
}) {
  const [step, setStep] = useState<'identity' | 'volume' | 'password'>('identity');
  const [existing, setExisting] = useState(false);
  const [problems, setProblems] = useState<Problems>({});
  const [sending, setSending] = useState(false);
  // Confirmação de humano (Turnstile) na etapa da senha, quando ligada no servidor.
  const [humanToken, setHumanToken] = useState<string | null>(null);
  const [humanReset, setHumanReset] = useState(0);
  const lock = useRef(false);
  const offer = settings?.offer;
  const turnstileSiteKey = settings?.turnstileSiteKey || undefined;
  const patch = (value: Partial<Draft>) => setDraft((current) => ({ ...current, ...value }));
  const go = (next: typeof step) => {
    setProblems({});
    setStep(next);
  };

  const send = async () => {
    if (lock.current) return;
    lock.current = true;
    setSending(true);
    setProblems({});
    try {
      const origin = currentOrigin();
      const challenge = await api.post<PendingSignup>(
        '/auth/signup',
        {
          name: draft.name.trim(),
          email: draft.email,
          password: draft.password,
          ...phonePayload(draft.phone),
          ...(draft.volume ? { processVolume: draft.volume } : {}),
          ...(hasOrigin(origin) ? { origin } : {}),
        },
        undefined,
        humanToken ? { headers: { 'X-Turnstile-Token': humanToken } } : {},
      );
      onPending(challenge);
    } catch (error) {
      const fields = error instanceof ApiError && error.code === 'VALIDATION_ERROR' ? error.fieldErrors : {};
      // O token do Turnstile vale uma vez: qualquer falha pede um novo.
      if (turnstileSiteKey) setHumanReset((n) => n + 1);
      if (existingAccount(fields.email)) setExisting(true);
      else if (fields.turnstile) setProblems({ turnstile: fields.turnstile });
      else if (fields.email || fields.name || fields.phone) {
        setStep('identity');
        setProblems({ email: fields.email, name: fields.name, phone: fields.phone });
      } else
        setProblems({ password: fields.password, form: fields.password ? undefined : errorMessage(error) });
    } finally {
      lock.current = false;
      setSending(false);
    }
  };

  if (existing) {
    return (
      <ExistingAccount
        email={draft.email}
        onOtherEmail={() => {
          setExisting(false);
          patch({ email: '', password: '' });
          go('identity');
        }}
      />
    );
  }
  const progress = {
    step: { identity: 1, volume: 2, password: 3 }[step],
    total: 4,
    label: 'Andamento do cadastro',
  };
  if (step === 'identity') {
    return (
      <IdentityStep
        offer={offer}
        google={!!settings?.googleLoginEnabled}
        apple={!!settings?.appleLoginEnabled}
        progress={progress}
        draft={draft}
        patch={patch}
        problems={problems}
        setProblems={setProblems}
        onNext={() => go('volume')}
      />
    );
  }
  if (step === 'volume') {
    return (
      <VolumeStep
        progress={progress}
        value={draft.volume}
        onBack={() => go('identity')}
        onPick={(volume) => {
          patch({ volume });
          go('password');
        }}
      />
    );
  }
  return (
    <PasswordStep
      offer={offer}
      progress={progress}
      password={draft.password}
      problems={problems}
      setProblems={setProblems}
      sending={sending}
      onChange={(password) => patch({ password })}
      onBack={() => go('volume')}
      onSend={() => void send()}
      human={
        turnstileSiteKey
          ? { siteKey: turnstileSiteKey, token: humanToken, onToken: setHumanToken, resetKey: humanReset }
          : undefined
      }
    />
  );
}

/** 3: a senha, que cria a conta; ao enviar, um aguarde cobre a tela até o código sair por e-mail. */
function PasswordStep({
  offer,
  progress,
  password,
  problems,
  setProblems,
  sending,
  onChange,
  onBack,
  onSend,
  human,
}: {
  offer: Offer;
  progress: StepProgress;
  password: string;
  problems: Problems;
  setProblems: Dispatch<SetStateAction<Problems>>;
  sending: boolean;
  onChange: (password: string) => void;
  onBack: () => void;
  onSend: () => void;
  /** Confirmação de humano do Cloudflare (Turnstile), antes do botão de criar a conta. */
  human?: { siteKey: string; token: string | null; onToken: (token: string | null) => void; resetKey: number };
}) {
  return (
    <AccessPage brand="login" showcase="signup" headerEnd={signInHeader} size="wide" aside={signInAside}>
      <AccessCard progress={progress} labelledBy="signup-title">
        <AccessHeading id="signup-title" title="Falta pouco: a sua senha">
          Escolha a senha que você vai usar para entrar no Orvya.
        </AccessHeading>
        <form
          noValidate
          className="flex flex-col gap-5"
          aria-labelledby="signup-title"
          onSubmit={(event) => {
            event.preventDefault();
            if ([...password].length < 6) {
              setProblems({ password: 'Use pelo menos 6 caracteres.' });
              return;
            }
            if (human && !human.token) {
              setProblems({ turnstile: 'Aguarde a confirmação de que você é humano.' });
              return;
            }
            onSend();
          }}
        >
          <Field
            htmlFor="signup-password"
            label="Crie uma senha"
            required
            hint="Use pelo menos 6 caracteres."
            error={problems.password}
          >
            <PasswordInput
              id="signup-password"
              autoComplete="new-password"
              autoFocus
              placeholder="Sua senha"
              value={password}
              disabled={sending}
              onChange={(event) => {
                onChange(event.target.value);
                setProblems({});
              }}
            />
          </Field>
          <PasswordTips value={password} />
          {human && (
            <div className="access-human">
              <p className="access-human-label">Confirme que você é humano</p>
              <Turnstile
                siteKey={human.siteKey}
                resetKey={human.resetKey}
                onToken={(token) => {
                  human.onToken(token);
                  if (token) setProblems((current) => ({ ...current, turnstile: undefined }));
                }}
              />
              {problems.turnstile && <p className="access-human-error">{problems.turnstile}</p>}
            </div>
          )}
          {problems.form && <Banner tone="danger">{problems.form}</Banner>}
          <AccessActions onBack={onBack} backDisabled={sending}>
            <Button type="submit" size="lg" loading={sending}>
              {offer?.trialEnabled ? 'Começar meu teste grátis' : 'Criar minha conta'}
            </Button>
          </AccessActions>
        </form>
        <div className="flex flex-col gap-2">
          <TrialNote offer={offer} />
          <SignupConsent action="Ao criar a conta" />
        </div>
      </AccessCard>
      {sending && <ProcessingOverlay label="Um momento, estamos preparando a sua conta…" />}
    </AccessPage>
  );
}

type StepProgress = { step: number; total: number; label: string };

/**
 * 1: nome, e-mail e o celular opcional (ou o Google, ou a Apple). O celular fica aqui, e não em etapa própria: o
 * preenchimento automático do navegador traz os três de uma vez e o cadastro segue sem ele. A API confere o e-mail só
 * no envio, na etapa da senha.
 */
function IdentityStep({
  offer,
  google,
  apple,
  progress,
  draft,
  patch,
  problems,
  setProblems,
  onNext,
}: {
  offer: Offer;
  google: boolean;
  apple: boolean;
  progress: StepProgress;
  draft: Draft;
  patch: (value: Partial<Draft>) => void;
  problems: Problems;
  setProblems: Dispatch<SetStateAction<Problems>>;
  onNext: () => void;
}) {
  const navigate = useNavigate();
  const nameInput = useRef<HTMLInputElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const phoneInput = useRef<HTMLInputElement>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const name =
      draft.name.trim().length < 2
        ? draft.name.trim()
          ? 'Escreva o nome completo.'
          : 'Conte pra gente o seu nome.'
        : undefined;
    const parsed = emailSchema.safeParse(draft.email);
    const email = parsed.success
      ? undefined
      : draft.email.trim()
        ? 'Confira o e-mail digitado.'
        : 'Informe o e-mail que você vai usar.';
    const phone = phoneProblem(draft.phone);
    if (name || email || phone) {
      setProblems({ name, email, phone });
      (name ? nameInput : email ? emailInput : phoneInput).current?.focus();
      return;
    }
    if (parsed.success) patch({ email: parsed.data });
    onNext();
  };
  return (
    <AccessPage brand="login" showcase="signup" headerEnd={signInHeader} size="wide" aside={signInAside}>
      <AccessCard progress={progress} labelledBy="signup-title">
        <AccessHeading id="signup-title" title="Comece a usar o Orvya">
          {offerLine(offer)}
        </AccessHeading>
        <GoogleErrorBanner />
        {(google || apple) && (
          <>
            {/* Google e Apple empilhados antes do e-mail, em botões largos, como no cadastro do Cloudflare (17/12/2026). */}
            <div className="access-social" data-stack="">
              {google && (
                <GoogleButton
                  tile
                  tileText="Continuar com o Google"
                  purpose="SIGNUP"
                  label="Cadastrar com o Google"
                  next="/app"
                />
              )}
              {apple && (
                <AppleSignupButton
                  tile
                  tileText="Continuar com a Apple"
                  onDone={(redirectTo) => navigate(redirectTo, { replace: true })}
                />
              )}
            </div>
            <AccessOr label="" />
          </>
        )}
        <form noValidate className="flex flex-col gap-5" aria-labelledby="signup-title" onSubmit={submit}>
          <Field htmlFor="signup-name" label="Como você se chama?" required error={problems.name}>
            <TextInput
              ref={nameInput}
              id="signup-name"
              autoComplete="name"
              autoFocus
              placeholder="Nome e sobrenome"
              maxLength={120}
              value={draft.name}
              onChange={(event) => {
                patch({ name: event.target.value });
                setProblems((current) => ({ ...current, name: undefined }));
              }}
            />
          </Field>
          <Field htmlFor="signup-email" label="Qual é o seu melhor e-mail?" required error={problems.email}>
            <TextInput
              ref={emailInput}
              id="signup-email"
              type="email"
              autoComplete="email"
              placeholder="voce@escritorio.com.br"
              value={draft.email}
              onChange={(event) => {
                patch({ email: event.target.value });
                setProblems((current) => ({ ...current, email: undefined }));
              }}
            />
          </Field>
          <PhoneField
            ref={phoneInput}
            value={draft.phone}
            error={problems.phone}
            onChange={(phone) => {
              patch({ phone });
              setProblems((current) => ({ ...current, phone: undefined }));
            }}
          />
          <Button type="submit" size="lg" block>
            Continuar
          </Button>
        </form>
        <div className="flex flex-col gap-2">
          <TrialNote offer={offer} />
          <p className="access-legal">
            Ao continuar, você aceita os{' '}
            <a href={siteUrl('/termos')} target="_blank" rel="noreferrer">
              Termos de Uso
            </a>{' '}
            e a{' '}
            <a href={siteUrl('/privacidade')} target="_blank" rel="noreferrer">
              Política de Privacidade
            </a>{' '}
            do Orvya.
          </p>
        </div>
      </AccessCard>
    </AccessPage>
  );
}

/**
 * 2: tamanho da carteira de processos, num clique. Pelo Google e pela Apple é a última etapa, a que cria a conta: aí o
 * cartão também leva o aviso legal, o lembrete do teste (`creates`) e o aguarde do envio (`sending`).
 */
function VolumeStep({
  progress,
  value,
  onBack,
  onPick,
  creates,
  sending,
  offer,
  problem,
}: {
  progress: StepProgress;
  value: SignupProcessVolume | '';
  onBack: () => void;
  onPick: (value: SignupProcessVolume) => void;
  /** A escolha cria a conta (Google e Apple): o cartão ganha o aviso legal e o lembrete do teste. */
  creates?: boolean;
  sending?: boolean;
  offer?: Offer;
  problem?: string;
}) {
  return (
    <AccessPage brand="login" showcase="signup" headerEnd={signInHeader} size="wide" aside={signInAside}>
      <AccessCard progress={progress} labelledBy="signup-title">
        <AccessHeading id="signup-title" title="Qual é o tamanho da sua carteira de processos?">
          Com essa resposta, conhecemos melhor o seu escritório.
        </AccessHeading>
        <ChoiceList
          label="Tamanho da carteira de processos"
          options={VOLUME_OPTIONS}
          value={value}
          disabled={sending}
          onPick={onPick}
        />
        {problem && <Banner tone="danger">{problem}</Banner>}
        <AccessActions onBack={onBack} backDisabled={sending} />
        {creates && (
          <div className="flex flex-col gap-2">
            <TrialNote offer={offer} />
            <SignupConsent action="Ao escolher o tamanho da carteira" />
          </div>
        )}
      </AccessCard>
      {sending && <ProcessingOverlay label="Um momento, estamos preparando a sua conta…" />}
    </AccessPage>
  );
}

/**
 * Celular opcional do cadastro, ao lado do nome e do e-mail: sem etapa própria (12/2026) e sem confirmação. Em branco,
 * a chave nem vai no envio; preenchido, vale o formato de celular com DDD.
 */
const PhoneField = forwardRef<
  HTMLInputElement,
  { value: string; error?: string; disabled?: boolean; onChange: (value: string) => void }
>(function PhoneField({ value, error, disabled, onChange }, ref) {
  return (
    <Field
      htmlFor="signup-phone"
      label="Celular com DDD"
      error={error}
    >
      <MaskedInput
        ref={ref}
        id="signup-phone"
        mask="phone"
        type="tel"
        autoComplete="tel-national"
        placeholder="(00) 00000-0000"
        value={value}
        disabled={disabled}
        onChange={onChange}
      />
    </Field>
  );
});

/** E-mail de uma conta que já existe: entrar, recuperar a senha ou usar outro e-mail. */
function ExistingAccount({ email, onOtherEmail }: { email: string; onOtherEmail: () => void }) {
  return (
    <AccessPage brand="login" showcase="signup" headerEnd={signInHeader} size="wide">
      <AccessCard labelledBy="signup-title">
        <AccessHeading id="signup-title" title="Esse e-mail já tem conta no Orvya">
          Encontramos uma conta com <strong className="text-foreground">{email}</strong>. Entre para continuar
          ou recupere a senha.
        </AccessHeading>
        <div className="flex flex-col gap-3">
          <Button asChild size="lg" block>
            <Link to="/login" state={{ email }}>
              Entrar com este e-mail
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline" block>
            <Link to="/forgot-password" state={{ email }}>
              Recuperar a senha
            </Link>
          </Button>
        </div>
        <Button variant="link" className="self-center" onClick={onOtherEmail}>
          Usar outro e-mail
        </Button>
      </AccessCard>
    </AccessPage>
  );
}

/** 5: código de seis dígitos enviado por e-mail; corrigir o e-mail reenvia o código no mesmo cadastro. */
function ConfirmEmailStep({
  pending,
  onPending,
  onRestart,
}: {
  pending: PendingSignup;
  onPending: (value: PendingSignup | null) => void;
  onRestart: () => void;
}) {
  const navigate = useNavigate();
  const refresh = useRefreshMe();
  const preview = useAccessPreview();
  const [code, setCode] = useState('');
  const [editing, setEditing] = useState(false);
  const [email, setEmail] = useState(pending.email);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const lock = useRef(false);
  const { wait, expired } = useCodeTimer(pending.resendAt, pending.expiresAt);

  const resend = async (correctEmail = false) => {
    if (lock.current) return;
    if (correctEmail && !emailSchema.safeParse(email).success) {
      setProblem('Confira o e-mail digitado.');
      return;
    }
    if (preview) {
      setEditing(false);
      setCode('');
      setProblem('');
      setNotice('Enviamos um novo código. Se não chegar em alguns minutos, olhe o spam.');
      return;
    }
    lock.current = true;
    setBusy(true);
    setProblem('');
    setNotice('');
    try {
      const value = await api.post<PendingSignup>('/auth/signup/resend', {
        token: pending.token,
        ...(correctEmail ? { email } : {}),
      });
      onPending(value);
      setEmail(value.email);
      setEditing(false);
      setCode('');
      setNotice('Enviamos um novo código. Se não chegar em alguns minutos, olhe o spam.');
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const confirm = async (event: FormEvent) => {
    event.preventDefault();
    if (lock.current) return;
    if (editing) {
      await resend(true);
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      setProblem('Digite os seis números do código.');
      return;
    }
    if (preview) {
      preview.go('welcome-goal');
      return;
    }
    lock.current = true;
    setBusy(true);
    setProblem('');
    try {
      const result = await api.post<{ redirectTo: string }>('/auth/signup/verify', {
        token: pending.token,
        code,
      });
      storePendingSignup(null);
      await refresh();
      // Cadastro novo segue para a configuração inicial; a confirmação repetida volta ao destino que a API indicar.
      navigate(result.redirectTo === '/app/workspace' ? welcomePath() : result.redirectTo, { replace: true });
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  return (
    <AccessPage brand="login" showcase="signup" headerEnd={signInHeader} size="wide">
      <AccessCard progress={{ step: 4, total: 4, label: 'Andamento do cadastro' }} labelledBy="signup-title">
        <AccessHeading id="signup-title" title="Confirme o seu e-mail">
          Mandamos um código de 6 dígitos para <strong className="text-foreground">{pending.email}</strong>.
          Se não aparecer, olhe também o spam.
        </AccessHeading>
        <form noValidate className="flex flex-col gap-5" aria-labelledby="signup-title" onSubmit={confirm}>
          {editing ? (
            <Field htmlFor="signup-new-email" label="E-mail correto" required>
              <TextInput
                id="signup-new-email"
                type="email"
                autoComplete="email"
                autoFocus
                value={email}
                disabled={busy}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setProblem('');
                }}
              />
            </Field>
          ) : (
            <CodeInput
              id="signup-code"
              label="Código recebido"
              autoFocus
              value={code}
              disabled={busy}
              hint={expired ? 'O código venceu. Peça outro abaixo.' : 'O código vale por 15 minutos.'}
              onChange={(value) => {
                setCode(value);
                setProblem('');
              }}
            />
          )}
          {problem && (
            <p role="alert" className="m-0 text-sm text-destructive">
              {problem}
            </p>
          )}
          {notice && (
            <p role="status" className="m-0 text-sm text-muted-foreground">
              {notice}
            </p>
          )}
          <Button type="submit" size="lg" block loading={busy} disabled={editing ? wait > 0 : expired}>
            {editing ? 'Salvar e reenviar o código' : 'Confirmar e entrar'}
          </Button>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <Button variant="link" className="px-0" disabled={busy || wait > 0} onClick={() => void resend()}>
              {wait > 0 ? `Reenviar em ${wait} s` : 'Reenviar código'}
            </Button>
            <Button
              variant="link"
              className="px-0"
              disabled={busy}
              onClick={() => {
                setEditing(!editing);
                setProblem('');
              }}
            >
              {editing ? 'Voltar ao código' : 'Corrigir e-mail'}
            </Button>
          </div>
        </form>
        <p className="access-legal text-center">
          Errou o endereço ou quer usar outro?{' '}
          <button
            type="button"
            className="access-inline-link cursor-pointer bg-transparent p-0"
            disabled={busy}
            onClick={onRestart}
          >
            Recomeçar com outro e-mail
          </button>
        </p>
      </AccessCard>
    </AccessPage>
  );
}

const PROVIDERS = {
  google: {
    account: 'conta Google',
    loading: 'Buscando os dados da sua conta Google…',
    failed: 'Não deu para continuar o cadastro com o Google.',
  },
  apple: {
    account: 'conta Apple',
    loading: 'Buscando os dados do seu ID Apple…',
    failed: 'Não deu para continuar o cadastro com a Apple.',
  },
} as const;

/**
 * Pelo Google (`/signup?google=1`) ou pela Apple (`/signup?apple=1`): identidade e e-mail confirmados pelo provedor.
 * Nome confirmado (com o celular opcional) e carteira de processos, que já cria a conta, sem senha nem código.
 */
function ProviderSignup({
  provider,
  offer,
  notice,
}: {
  provider: keyof typeof PROVIDERS;
  offer: Offer;
  notice: boolean;
}) {
  const texts = PROVIDERS[provider];
  const info = useQuery({
    queryKey: [provider, 'signup'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{ email: string; name: string }>(`/auth/${provider}/signup`, undefined, { signal }),
    retry: false,
  });
  const navigate = useNavigate();
  const refresh = useRefreshMe();
  const [step, setStep] = useState<'identity' | 'volume'>('identity');
  const [draft, setDraft] = useState<ProviderDraft>({ name: '', volume: '', phone: '' });
  const [problems, setProblems] = useState<Problems>({});
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  const patch = (value: Partial<typeof draft>) => setDraft((current) => ({ ...current, ...value }));
  const go = (next: typeof step) => {
    setProblems({});
    setStep(next);
  };
  useEffect(() => {
    if (info.data?.name)
      setDraft((current) => (current.name ? current : { ...current, name: info.data.name }));
  }, [info.data?.name]);

  if (info.isPending)
    return (
      <AccessPage brand="login" showcase="signup" headerEnd={signInHeader}>
        <AccessCard>
          <Spinner label={texts.loading} />
        </AccessCard>
      </AccessPage>
    );
  if (info.isError) {
    return (
      <AccessPage brand="login" showcase="signup" headerEnd={signInHeader} aside={signInAside}>
        <AccessCard>
          <ErrorCard title={texts.failed} error={info.error} onRetry={() => void info.refetch()} />
          <Button asChild size="lg" variant="outline" block>
            <Link to="/signup">Voltar ao cadastro</Link>
          </Button>
        </AccessCard>
      </AccessPage>
    );
  }

  const send = async (volume: SignupProcessVolume | '') => {
    if (lock.current) return;
    lock.current = true;
    setSending(true);
    setProblems({});
    try {
      // No Google, a origem guardada no servidor na ida vale mais; esta cobre o popup e a Apple.
      const origin = currentOrigin();
      await api.post<{ redirectTo: string }>(`/auth/${provider}/signup`, {
        name: draft.name.trim(),
        ...phonePayload(draft.phone),
        ...(volume ? { processVolume: volume } : {}),
        ...(hasOrigin(origin) ? { origin } : {}),
      });
      await refresh();
      navigate(welcomePath(), { replace: true });
    } catch (error) {
      const fields = error instanceof ApiError && error.code === 'VALIDATION_ERROR' ? error.fieldErrors : {};
      if (fields.name || fields.phone) {
        setStep('identity');
        setProblems({ name: fields.name, phone: fields.phone });
      } else setProblems({ form: errorMessage(error) });
    } finally {
      lock.current = false;
      setSending(false);
    }
  };

  const progress = {
    step: { identity: 1, volume: 2 }[step],
    total: 2,
    label: 'Andamento do cadastro',
  };
  if (step === 'volume')
    return (
      <VolumeStep
        progress={progress}
        value={draft.volume}
        creates
        sending={sending}
        offer={offer}
        problem={problems.form}
        onBack={() => go('identity')}
        onPick={(volume) => {
          patch({ volume });
          void send(volume);
        }}
      />
    );
  return (
    <ProviderIdentityStep
      provider={provider}
      email={info.data.email}
      notice={notice}
      progress={progress}
      draft={draft}
      patch={patch}
      problems={problems}
      setProblems={setProblems}
      onNext={() => go('volume')}
    />
  );
}

type ProviderDraft = { name: string; volume: SignupProcessVolume | ''; phone: string };

/** 1 pelo Google ou pela Apple: o nome (já trazido do provedor) e o celular opcional, com o e-mail do provedor. */
function ProviderIdentityStep({
  provider,
  email,
  notice,
  progress,
  draft,
  patch,
  problems,
  setProblems,
  onNext,
}: {
  provider: keyof typeof PROVIDERS;
  email: string;
  notice: boolean;
  progress: StepProgress;
  draft: ProviderDraft;
  patch: (value: Partial<ProviderDraft>) => void;
  problems: Problems;
  setProblems: Dispatch<SetStateAction<Problems>>;
  onNext: () => void;
}) {
  const texts = PROVIDERS[provider];
  const phoneInput = useRef<HTMLInputElement>(null);
  return (
    <AccessPage brand="login" showcase="signup" headerEnd={signInHeader} size="wide" aside={signInAside}>
      <AccessCard progress={progress} labelledBy="signup-title">
        <AccessHeading id="signup-title" title="Comece a usar o Orvya">
          Você está usando a {texts.account} <strong className="text-foreground">{email}</strong>.
        </AccessHeading>
        {notice && (
          <Banner tone="info">Ainda não há conta Orvya ligada a este Google. Crie a sua agora.</Banner>
        )}
        <form
          noValidate
          className="flex flex-col gap-5"
          aria-labelledby="signup-title"
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.name.trim().length < 2) {
              setProblems({
                name: draft.name.trim() ? 'Escreva o nome completo.' : 'Conte pra gente o seu nome.',
              });
              return;
            }
            const phone = phoneProblem(draft.phone);
            if (phone) {
              setProblems({ phone });
              phoneInput.current?.focus();
              return;
            }
            onNext();
          }}
        >
          <Field htmlFor="signup-name" label="Como você se chama?" required error={problems.name}>
            <TextInput
              id="signup-name"
              autoComplete="name"
              autoFocus
              placeholder="Nome e sobrenome"
              maxLength={120}
              value={draft.name}
              onChange={(event) => {
                patch({ name: event.target.value });
                setProblems({});
              }}
            />
          </Field>
          <PhoneField
            ref={phoneInput}
            value={draft.phone}
            error={problems.phone}
            onChange={(phone) => {
              patch({ phone });
              setProblems({});
            }}
          />
          <Button type="submit" size="lg" block>
            Continuar
          </Button>
        </form>
        <Button variant="link" asChild className="self-center">
          <Link to="/signup">Usar outro e-mail</Link>
        </Button>
      </AccessCard>
    </AccessPage>
  );
}

/** Cadastro desligado no Super Admin. */
function SignupClosed() {
  return (
    <AccessPage brand="login" showcase="signup" headerEnd={signInHeader} aside={signInAside}>
      <AccessCard labelledBy="signup-title">
        <AccessHeading id="signup-title" title="Cadastro indisponível no momento" />
        <Banner tone="warning">
          Não estamos abrindo novos escritórios agora. Tente mais tarde ou fale com o suporte.
        </Banner>
        <Button asChild size="lg" variant="outline" block>
          <Link to="/login">Ir para o login</Link>
        </Button>
      </AccessCard>
    </AccessPage>
  );
}

const PREVIEW_EMAIL = 'maria@escritorio.com.br';

/**
 * Telas do cadastro na prévia do Super Admin: as mesmas etapas acima, com as condições reais do cadastro (teste grátis,
 * Google e Apple, de `/public/settings`), sem chamar a API. Os botões passam para a tela seguinte da prévia.
 */
export function SignupPreview() {
  const preview = useAccessPreview()!;
  const settings = useAccessSettings().data;
  const offer = settings?.offer;
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [providerDraft, setProviderDraft] = useState<ProviderDraft>({
    name: 'Maria Silva',
    volume: '',
    phone: '',
  });
  const [lastProvider, setLastProvider] = useState<keyof typeof PROVIDERS>('google');
  const [problems, setProblems] = useState<Problems>({});
  const [pending] = useState<PendingSignup>(() => ({
    token: 'previa',
    email: PREVIEW_EMAIL,
    expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    resendAt: new Date(Date.now() + 45_000).toISOString(),
  }));
  const sendingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const { screen } = preview;
  const provider =
    screen === 'apple-identity' ? 'apple' : screen === 'google-identity' ? 'google' : lastProvider;
  // O aguarde segue para o código como no app; escolher outra tela no meio cancela a troca.
  useEffect(() => {
    if (screen !== 'signup-sending') clearTimeout(sendingTimer.current);
  }, [screen]);
  useEffect(() => () => clearTimeout(sendingTimer.current), []);
  useEffect(() => setLastProvider(provider), [provider]);
  const go = (next: AccessPreviewScreen) => {
    setProblems({});
    preview.go(next);
  };
  const patch = (value: Partial<Draft>) => setDraft((current) => ({ ...current, ...value }));
  const patchProvider = (value: Partial<ProviderDraft>) =>
    setProviderDraft((current) => ({ ...current, ...value }));
  const emailProgress = (step: number) => ({ step, total: 4, label: 'Andamento do cadastro' });
  const providerProgress = (step: number) => ({ step, total: 2, label: 'Andamento do cadastro' });
  const restart = () => {
    patch({ email: '', password: '' });
    go('signup-identity');
  };

  switch (screen) {
    case 'signup-identity':
      return (
        <IdentityStep
          offer={offer}
          google={!!settings?.googleLoginEnabled}
          apple={!!settings?.appleLoginEnabled}
          progress={emailProgress(1)}
          draft={draft}
          patch={patch}
          problems={problems}
          setProblems={setProblems}
          onNext={() => go('signup-volume')}
        />
      );
    case 'signup-volume':
      return (
        <VolumeStep
          progress={emailProgress(2)}
          value={draft.volume}
          onBack={() => go('signup-identity')}
          onPick={(volume) => {
            patch({ volume });
            go('signup-password');
          }}
        />
      );
    case 'signup-password':
    case 'signup-sending':
      return (
        <PasswordStep
          offer={offer}
          progress={emailProgress(3)}
          password={draft.password}
          problems={problems}
          setProblems={setProblems}
          sending={screen === 'signup-sending'}
          onChange={(password) => patch({ password })}
          onBack={() => go('signup-volume')}
          onSend={() => {
            go('signup-sending');
            sendingTimer.current = setTimeout(() => go('signup-code'), 2500);
          }}
        />
      );
    case 'signup-code':
      return <ConfirmEmailStep pending={pending} onPending={() => undefined} onRestart={restart} />;
    case 'signup-existing':
      return <ExistingAccount email={draft.email || PREVIEW_EMAIL} onOtherEmail={restart} />;
    case 'signup-closed':
      return <SignupClosed />;
    case 'google-identity':
    case 'apple-identity':
      return (
        <ProviderIdentityStep
          provider={provider}
          email={PREVIEW_EMAIL}
          notice={false}
          progress={providerProgress(1)}
          draft={providerDraft}
          patch={patchProvider}
          problems={problems}
          setProblems={setProblems}
          onNext={() => go('provider-volume')}
        />
      );
    case 'provider-volume':
      return (
        <VolumeStep
          progress={providerProgress(2)}
          value={providerDraft.volume}
          creates
          offer={offer}
          onBack={() => go(provider === 'google' ? 'google-identity' : 'apple-identity')}
          onPick={(volume) => {
            patchProvider({ volume });
            go('welcome-goal');
          }}
        />
      );
    default:
      return null;
  }
}
