import { useEffect, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  email as emailSchema,
  hasOrigin,
  mobilePhoneDigits,
  mobilePhoneSchema,
  SIGNUP_PROCESS_VOLUME_LABELS,
  SIGNUP_SOURCE_LABELS,
  type SignupProcessVolume,
  type SignupSource,
} from '@orvya/shared';
import {
  Banner,
  Button,
  CodeInput,
  Field,
  MaskedInput,
  PasswordInput,
  Select,
  Spinner,
  TextInput,
} from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { captureOrigin, currentOrigin } from '@/lib/origin';
import { siteUrl } from '@/lib/siteLinks';
import { useCodeTimer } from '@/lib/useCodeTimer';
import { GoogleButton, GoogleErrorBanner } from '@/components/GoogleSignIn';
import { AppleSignupButton } from '@/components/AppleSignInButton';
import { ErrorCard } from '@/components/ErrorCard';
import {
  AccessActions,
  AccessCard,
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

type Offer = AccessSettings['offer'];
type HowHeard = { source: SignupSource | ''; other: string };
/** O que a pessoa já respondeu: volta preenchido quando ela anda para trás ou recomeça com outro e-mail. */
type Draft = {
  name: string;
  email: string;
  volume: SignupProcessVolume | '';
  phone: string;
  howHeard: HowHeard;
  password: string;
};
type Problems = Partial<Record<'name' | 'email' | 'phone' | 'other' | 'password' | 'form', string>>;

const EMPTY_DRAFT: Draft = {
  name: '',
  email: '',
  volume: '',
  phone: '',
  howHeard: { source: '', other: '' },
  password: '',
};
const VOLUME_OPTIONS = (Object.keys(SIGNUP_PROCESS_VOLUME_LABELS) as SignupProcessVolume[]).map((value) => ({
  value,
  label: SIGNUP_PROCESS_VOLUME_LABELS[value],
}));
const SOURCE_OPTIONS = (Object.keys(SIGNUP_SOURCE_LABELS) as SignupSource[]).map((value) => ({
  value,
  label: SIGNUP_SOURCE_LABELS[value],
}));
/** Recusa do e-mail de uma conta que já existe (AuthService::SIGNUP_EXISTS). */
const existingAccount = (message?: string) => !!message?.startsWith('Este e-mail já possui cadastro');
/** "Como conheceu o Orvya?" é opcional: sem resposta, não vai. */
const attribution = ({ source, other }: HowHeard) =>
  source ? { sources: [source], other: source === 'OTHER' ? other.trim() : '' } : undefined;

const signInAside = (
  <>
    Já tem uma conta? <Link to="/login">Entrar</Link>
  </>
);

/**
 * Criar conta, no fluxo das telas públicas do Astrea: nome e e-mail, o tamanho da carteira de processos (um clique), o
 * celular e a senha, com a barra de andamento no topo do cartão. Ao enviar, um aguarde cobre a tela; o escritório só é
 * criado depois do código enviado por e-mail, e a pessoa segue para a configuração inicial (`/boas-vindas`). Pelo Google,
 * o e-mail já vem confirmado: nome, carteira e celular, sem senha nem código.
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
  const [step, setStep] = useState<'identity' | 'volume' | 'phone' | 'password'>('identity');
  const [existing, setExisting] = useState(false);
  const [problems, setProblems] = useState<Problems>({});
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  const offer = settings?.offer;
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
      const challenge = await api.post<PendingSignup>('/auth/signup', {
        name: draft.name.trim(),
        email: draft.email,
        phone: mobilePhoneDigits(draft.phone),
        password: draft.password,
        attribution: attribution(draft.howHeard),
        ...(draft.volume ? { processVolume: draft.volume } : {}),
        ...(hasOrigin(origin) ? { origin } : {}),
      });
      onPending(challenge);
    } catch (error) {
      const fields = error instanceof ApiError && error.code === 'VALIDATION_ERROR' ? error.fieldErrors : {};
      if (existingAccount(fields.email)) setExisting(true);
      else if (fields.email || fields.name) {
        setStep('identity');
        setProblems({ email: fields.email, name: fields.name });
      } else if (fields.phone || fields['attribution.other']) {
        setStep('phone');
        setProblems({ phone: fields.phone, other: fields['attribution.other'] });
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
    step: { identity: 1, volume: 2, phone: 3, password: 4 }[step],
    total: 5,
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
          go('phone');
        }}
      />
    );
  }
  if (step === 'phone') {
    return (
      <PhoneStep
        progress={progress}
        draft={draft}
        patch={patch}
        problems={problems}
        setProblems={setProblems}
        onBack={() => go('volume')}
        onNext={() => go('password')}
      />
    );
  }
  return (
    <AccessPage brand="login" size="wide" aside={signInAside}>
      <AccessCard progress={progress} labelledBy="signup-title">
        <AccessHeading id="signup-title" title="Última etapa: a sua senha">
          Escolha a senha que você vai usar para entrar no Orvya.
        </AccessHeading>
        <form
          noValidate
          className="flex flex-col gap-5"
          aria-labelledby="signup-title"
          onSubmit={(event) => {
            event.preventDefault();
            if ([...draft.password].length < 6) {
              setProblems({ password: 'Use pelo menos 6 caracteres.' });
              return;
            }
            void send();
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
              value={draft.password}
              disabled={sending}
              onChange={(event) => {
                patch({ password: event.target.value });
                setProblems({});
              }}
            />
          </Field>
          <PasswordTips value={draft.password} />
          {problems.form && <Banner tone="danger">{problems.form}</Banner>}
          <AccessActions onBack={() => go('phone')} backDisabled={sending}>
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

/** 1: nome e e-mail (ou o Google, ou a Apple). A API confere o e-mail só no envio, na última etapa. */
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
    if (name || email) {
      setProblems({ name, email });
      (name ? nameInput : emailInput).current?.focus();
      return;
    }
    if (parsed.success) patch({ email: parsed.data });
    onNext();
  };
  return (
    <AccessPage brand="login" size="wide" aside={signInAside}>
      <AccessCard progress={progress} labelledBy="signup-title">
        <AccessHeading id="signup-title" title="Comece a usar o Orvya">
          {offerLine(offer)}
        </AccessHeading>
        <GoogleErrorBanner />
        <form noValidate className="flex flex-col gap-5" aria-labelledby="signup-title" onSubmit={submit}>
          <Field htmlFor="signup-name" label="Como você se chama?" error={problems.name}>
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
          <Field htmlFor="signup-email" label="Qual é o seu melhor e-mail?" error={problems.email}>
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
          <Button type="submit" size="lg" block>
            Continuar
          </Button>
        </form>
        {(google || apple) && (
          <>
            <AccessOr />
            <div className="flex flex-col gap-3">
              {google && <GoogleButton purpose="SIGNUP" label="Cadastrar com o Google" next="/app" />}
              {apple && (
                <AppleSignupButton onDone={(redirectTo) => navigate(redirectTo, { replace: true })} />
              )}
            </div>
          </>
        )}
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

/** 2: tamanho da carteira de processos, num clique. */
function VolumeStep({
  progress,
  value,
  onBack,
  onPick,
}: {
  progress: StepProgress;
  value: SignupProcessVolume | '';
  onBack: () => void;
  onPick: (value: SignupProcessVolume) => void;
}) {
  return (
    <AccessPage brand="login" size="wide" aside={signInAside}>
      <AccessCard progress={progress} labelledBy="signup-title">
        <AccessHeading id="signup-title" title="Qual é o tamanho da sua carteira de processos?">
          Com essa resposta, conhecemos melhor o seu escritório.
        </AccessHeading>
        <ChoiceList
          label="Tamanho da carteira de processos"
          options={VOLUME_OPTIONS}
          value={value}
          onPick={onPick}
        />
        <AccessActions onBack={onBack} />
      </AccessCard>
    </AccessPage>
  );
}

/** Celular com DDD (obrigatório, sem confirmação) e "Como conheceu o Orvya?" (opcional). */
function PhoneFields({
  draft,
  patch,
  problems,
  setProblems,
  disabled,
}: {
  draft: { phone: string; howHeard: HowHeard };
  patch: (value: { phone?: string; howHeard?: HowHeard }) => void;
  problems: Problems;
  setProblems: Dispatch<SetStateAction<Problems>>;
  disabled?: boolean;
}) {
  return (
    <>
      <Field htmlFor="signup-phone" label="Celular com DDD" required error={problems.phone}>
        <MaskedInput
          id="signup-phone"
          mask="phone"
          type="tel"
          autoComplete="tel-national"
          autoFocus
          placeholder="(00) 00000-0000"
          value={draft.phone}
          disabled={disabled}
          onChange={(phone) => {
            patch({ phone });
            setProblems((current) => ({ ...current, phone: undefined }));
          }}
        />
      </Field>
      <Field htmlFor="signup-source" label="Como conheceu o Orvya?" hint="Opcional.">
        <Select
          id="signup-source"
          value={draft.howHeard.source}
          disabled={disabled}
          placeholder="Escolha uma opção"
          options={SOURCE_OPTIONS}
          onChange={(event) =>
            patch({ howHeard: { ...draft.howHeard, source: event.target.value as SignupSource | '' } })
          }
        />
      </Field>
      {draft.howHeard.source === 'OTHER' && (
        <Field htmlFor="signup-source-other" label="Conte como foi" required error={problems.other}>
          <TextInput
            id="signup-source-other"
            maxLength={300}
            value={draft.howHeard.other}
            disabled={disabled}
            onChange={(event) => {
              patch({ howHeard: { ...draft.howHeard, other: event.target.value } });
              setProblems((current) => ({ ...current, other: undefined }));
            }}
          />
        </Field>
      )}
    </>
  );
}

/** Confere o celular e o "Outros" antes de seguir; devolve os problemas ou nada. */
function checkPhone(draft: { phone: string; howHeard: HowHeard }): Problems | null {
  const phone = mobilePhoneSchema.safeParse(draft.phone);
  const other =
    draft.howHeard.source === 'OTHER' && draft.howHeard.other.trim().length < 2
      ? 'Conte como conheceu o Orvya.'
      : undefined;
  if (phone.success && !other) return null;
  return { phone: phone.success ? undefined : phone.error.issues[0]?.message, other };
}

/** 3: celular. */
function PhoneStep({
  progress,
  draft,
  patch,
  problems,
  setProblems,
  onBack,
  onNext,
}: {
  progress: StepProgress;
  draft: Draft;
  patch: (value: Partial<Draft>) => void;
  problems: Problems;
  setProblems: Dispatch<SetStateAction<Problems>>;
  onBack: () => void;
  onNext: () => void;
}) {
  return (
    <AccessPage brand="login" size="wide" aside={signInAside}>
      <AccessCard progress={progress} labelledBy="signup-title">
        <AccessHeading id="signup-title" title="Qual é o seu celular?">
          Sem propaganda: usamos só para falar com você sobre a sua conta.
        </AccessHeading>
        <form
          noValidate
          className="flex flex-col gap-5"
          aria-labelledby="signup-title"
          onSubmit={(event) => {
            event.preventDefault();
            const found = checkPhone(draft);
            if (found) {
              setProblems(found);
              return;
            }
            onNext();
          }}
        >
          <PhoneFields draft={draft} patch={patch} problems={problems} setProblems={setProblems} />
          <AccessActions onBack={onBack}>
            <Button type="submit" size="lg">
              Continuar
            </Button>
          </AccessActions>
        </form>
      </AccessCard>
    </AccessPage>
  );
}

/** E-mail de uma conta que já existe: entrar, recuperar a senha ou usar outro e-mail. */
function ExistingAccount({ email, onOtherEmail }: { email: string; onOtherEmail: () => void }) {
  return (
    <AccessPage brand="login" size="wide">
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
    <AccessPage brand="login" size="wide">
      <AccessCard progress={{ step: 5, total: 5, label: 'Andamento do cadastro' }} labelledBy="signup-title">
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
 * Nome, carteira de processos e celular, e a conta é criada direto na última etapa, sem senha nem código.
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
  const [step, setStep] = useState<'identity' | 'volume' | 'phone'>('identity');
  const [draft, setDraft] = useState<{
    name: string;
    volume: SignupProcessVolume | '';
    phone: string;
    howHeard: HowHeard;
  }>({ name: '', volume: '', phone: '', howHeard: { source: '', other: '' } });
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
      <AccessPage brand="login">
        <AccessCard>
          <Spinner label={texts.loading} />
        </AccessCard>
      </AccessPage>
    );
  if (info.isError) {
    return (
      <AccessPage brand="login" aside={signInAside}>
        <AccessCard>
          <ErrorCard title={texts.failed} error={info.error} onRetry={() => void info.refetch()} />
          <Button asChild size="lg" variant="outline" block>
            <Link to="/signup">Voltar ao cadastro</Link>
          </Button>
        </AccessCard>
      </AccessPage>
    );
  }

  const send = async () => {
    if (lock.current) return;
    lock.current = true;
    setSending(true);
    setProblems({});
    try {
      // No Google, a origem guardada no servidor na ida vale mais; esta cobre o popup e a Apple.
      const origin = currentOrigin();
      await api.post<{ redirectTo: string }>(`/auth/${provider}/signup`, {
        name: draft.name.trim(),
        phone: mobilePhoneDigits(draft.phone),
        attribution: attribution(draft.howHeard),
        ...(draft.volume ? { processVolume: draft.volume } : {}),
        ...(hasOrigin(origin) ? { origin } : {}),
      });
      await refresh();
      navigate(welcomePath(), { replace: true });
    } catch (error) {
      const fields = error instanceof ApiError && error.code === 'VALIDATION_ERROR' ? error.fieldErrors : {};
      if (fields.name) {
        setStep('identity');
        setProblems({ name: fields.name });
      } else
        setProblems({
          phone: fields.phone,
          other: fields['attribution.other'],
          form: fields.phone || fields['attribution.other'] ? undefined : errorMessage(error),
        });
    } finally {
      lock.current = false;
      setSending(false);
    }
  };

  const progress = {
    step: { identity: 1, volume: 2, phone: 3 }[step],
    total: 3,
    label: 'Andamento do cadastro',
  };
  if (step === 'volume')
    return (
      <VolumeStep
        progress={progress}
        value={draft.volume}
        onBack={() => go('identity')}
        onPick={(volume) => {
          patch({ volume });
          go('phone');
        }}
      />
    );
  if (step === 'phone') {
    return (
      <AccessPage brand="login" size="wide" aside={signInAside}>
        <AccessCard progress={progress} labelledBy="signup-title">
          <AccessHeading id="signup-title" title="Qual é o seu celular?">
            Sem propaganda: usamos só para falar com você sobre a sua conta.
          </AccessHeading>
          <form
            noValidate
            className="flex flex-col gap-5"
            aria-labelledby="signup-title"
            onSubmit={(event) => {
              event.preventDefault();
              const found = checkPhone(draft);
              if (found) {
                setProblems(found);
                return;
              }
              void send();
            }}
          >
            <PhoneFields
              draft={draft}
              patch={patch}
              problems={problems}
              setProblems={setProblems}
              disabled={sending}
            />
            {problems.form && <Banner tone="danger">{problems.form}</Banner>}
            <AccessActions onBack={() => go('volume')} backDisabled={sending}>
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
  return (
    <AccessPage brand="login" size="wide" aside={signInAside}>
      <AccessCard progress={progress} labelledBy="signup-title">
        <AccessHeading id="signup-title" title="Comece a usar o Orvya">
          Você está usando a {texts.account} <strong className="text-foreground">{info.data.email}</strong>.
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
            go('volume');
          }}
        >
          <Field htmlFor="signup-name" label="Como você se chama?" error={problems.name}>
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
    <AccessPage brand="login" aside={signInAside}>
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
