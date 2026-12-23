import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UFS, welcomeOabSchema, type SignupGoal } from '@orvya/shared';
import { Banner, Button, Field, Icon, Illustration, Select, TextInput, useToast } from '@orvya/ui';
import { Check, CircleCheck } from '@orvya/ui/icons';
import { Spinner as InlineSpinner } from '@orvya/ui/shadcn/spinner';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useMe, usePerms, useRefreshMe } from '@/lib/auth';
import { useWelcomeOabAllowed } from '@/modules/onboarding/welcomeOabState';
import { AccessCard, AccessFooter, AccessHeader, AccessHeading, WelcomeSteps } from './AccessFrame';
import { readSiteOab } from './accessData';
import { useAccessPreview } from './accessPreview';
import { WELCOME_GOAL_KEYS, WELCOME_GOALS } from './welcomeGoals';

type Screen = 'goal' | 'goal-done' | 'oab' | 'confirm' | 'team' | 'done';
type Oab = { oabNumber: string; oabUf: string };
type SearchProgress = {
  id: string;
  status: string;
  pending: boolean;
  found: number;
  imported: number;
  errorCode?: string | null;
  errorMessage?: string | null;
};

/** Tempo mínimo da faixa "Preparando a sua conta…", para a confirmação não piscar. */
const WORKING_MS = 900;
/** Inscrição de exemplo da prévia do Super Admin, quando ninguém digitou uma. */
const PREVIEW_OAB: Oab = { oabNumber: '123456', oabUf: 'SP' };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Configuração inicial (`/boas-vindas`), logo depois de criar a conta, no fluxo do Astrea: as etapas no topo (cadastro,
 * processos, confirmação, objetivo e equipe). A OAB vem primeiro (com o porquê ao lado): é ela que traz os processos e
 * liga as publicações do DJEN, o momento de valor do teste. Depois, a conferência dos dados, o objetivo e a confirmação
 * dele, o convite da equipe e a tela final com o atalho do objetivo. A OAB e a equipe
 * só aparecem para quem pode usá-las; "Pular e ir para o Orvya" sai a qualquer momento.
 */
export default function WelcomePage() {
  const me = useMe();
  if (me.sessionKind === 'PORTAL') return <Navigate to="/portal" replace />;
  if (!me.tenant) return <Navigate to={me.user.platformRole !== 'NONE' ? '/superadmin' : '/login'} replace />;
  if (me.tenant.readOnly || me.impersonation) return <Navigate to="/app/workspace" replace />;
  return <WelcomeFlow key={`${me.user.id}:${me.tenant.id}`} />;
}

/**
 * O fluxo da configuração inicial. Na prévia do Super Admin (`useAccessPreview`), a tela vem da prévia, nada vai para a
 * API e os botões que saem para o app ficam parados.
 */
export function WelcomeFlow() {
  const preview = useAccessPreview();
  const me = useMe();
  const perms = usePerms();
  const refresh = useRefreshMe();
  const toast = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const oabAllowed = useWelcomeOabAllowed();
  // As etapas valem para a visita inteira: começar a busca muda `welcomeOabPending`, mas a etapa continua na lista.
  const [withOab] = useState(() => oabAllowed && !!me.user.welcomeOabPending);
  const [withTeam] = useState(() => perms.can('admin.access'));
  const [localScreen, setLocalScreen] = useState<Screen>(() => (withOab ? 'oab' : 'goal'));
  const screen: Screen = preview ? (preview.screen.replace(/^welcome-/, '') as Screen) : localScreen;
  const setScreen = (next: Screen) => (preview ? preview.go(`welcome-${next}`) : setLocalScreen(next));
  const [goal, setGoal] = useState<SignupGoal | null>(null);
  const [oab, setOab] = useState<Oab>(() => {
    const fromSite = readSiteOab(params.get('oab'), params.get('uf'));
    return { oabNumber: fromSite?.oab ?? '', oabUf: fromSite?.uf ?? '' };
  });
  const [searchStarted, setSearchStarted] = useState(false);
  // A OAB vinda do site preenche a etapa e sai do endereço.
  useEffect(() => {
    if (!params.has('oab') && !params.has('uf')) return;
    const next = new URLSearchParams(params);
    next.delete('oab');
    next.delete('uf');
    setParams(next, { replace: true });
  }, [params, setParams]);

  const steps = [
    'Cadastro',
    ...(withOab ? ['Processos', 'Confirmação'] : []),
    'Objetivo',
    ...(withTeam ? ['Equipe'] : []),
  ];
  const stepIndex = {
    oab: 1,
    confirm: 2,
    goal: withOab ? 3 : 1,
    'goal-done': withOab ? 3 : 1,
    team: withOab ? 4 : 2,
    done: steps.length,
  }[screen];
  // A OAB vem antes do objetivo; depois do objetivo, a equipe (quem pode convidar) e a tela final.
  const afterOab = (): Screen => 'goal';
  const afterGoal = (): Screen => (withTeam ? 'team' : 'done');
  // Na prévia, as telas abertas direto pela lista mostram o primeiro objetivo e a inscrição de exemplo.
  const shownGoal = goal ?? (preview ? WELCOME_GOAL_KEYS[0]! : null);
  const shownOab = preview && !oab.oabNumber ? PREVIEW_OAB : oab;
  const chosen = shownGoal ? WELCOME_GOALS[shownGoal] : null;

  const chooseGoal = (value: SignupGoal) => {
    setGoal(value);
    // Endpoint novo: numa versão anterior do servidor ele ainda não existe, e a configuração segue sem gravar.
    if (!preview) void api.put('/me/signup-goal', { goal: value }).catch(() => undefined);
    setScreen('goal-done');
  };

  const decline = useMutation({
    mutationFn: () => api.del('/lawsuit-monitors/welcome-oab'),
    onSuccess: async () => {
      await refresh();
      setScreen(afterOab());
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const start = useMutation({
    mutationFn: async (input: Oab) => {
      const [result] = await Promise.all([
        api.post<{ id: string }>('/lawsuit-monitors/welcome-oab', input),
        wait(WORKING_MS),
      ]);
      return result;
    },
    onSuccess: async () => {
      setSearchStarted(true);
      await queryClient.invalidateQueries({ queryKey: ['onboarding', 'welcome-oab'] });
      await refresh();
      setScreen(afterOab());
    },
    onError: (error) => {
      // A busca já tinha começado (outra aba ou um clique repetido): segue adiante.
      if (error instanceof ApiError && error.code === 'WELCOME_COMPLETED') {
        setScreen(afterOab());
        return;
      }
    },
  });

  const exit = (
    <Button
      variant="ghost"
      size="sm"
      className="text-muted-foreground"
      onClick={() => !preview && navigate('/app/workspace', { replace: true })}
    >
      Pular e ir para o Orvya
    </Button>
  );
  let card: ReactNode;
  if (screen === 'goal') card = <GoalStep initial={goal} onNext={chooseGoal} />;
  else if (screen === 'goal-done' && chosen) {
    card = (
      <GoalConfirmed
        goal={shownGoal!}
        onBack={() => setScreen('goal')}
        onNext={() => setScreen(afterGoal())}
      />
    );
  } else if (screen === 'oab') {
    card = (
      <OabStep
        value={oab}
        onChange={setOab}
        busy={decline.isPending}
        onNext={() => setScreen('confirm')}
        onLater={() => setScreen(afterOab())}
        onDecline={() => (preview ? setScreen(afterOab()) : decline.mutate())}
      />
    );
  } else if (screen === 'confirm') {
    card = (
      <ConfirmStep
        name={me.user.name}
        oab={shownOab}
        working={start.isPending}
        failure={
          start.isError && !(start.error instanceof ApiError && start.error.code === 'WELCOME_COMPLETED')
            ? errorMessage(start.error)
            : ''
        }
        onBack={() => {
          start.reset();
          setScreen('oab');
        }}
        onConfirm={() => {
          if (!preview) return start.mutate(oab);
          setSearchStarted(true);
          setScreen(afterOab());
        }}
      />
    );
  } else if (screen === 'team') card = <TeamStep onDone={() => setScreen('done')} />;
  else card = <DoneStep goal={shownGoal} oab={searchStarted ? shownOab : null} />;

  return (
    <div className="access-page">
      <a className="skip-link" href="#conteudo">
        Pular para o conteúdo
      </a>
      <AccessHeader brand="app" end={screen !== 'done' ? exit : undefined} />
      <main id="conteudo" tabIndex={-1} className="access-main">
        <div className="welcome-shell">
          <WelcomeSteps steps={steps} current={stepIndex} />
          <div className="welcome-stage" data-layout={screen === 'oab' ? 'aside' : undefined}>
            {card}
            {screen === 'oab' && (
              <aside className="welcome-aside" aria-labelledby="why-oab">
                <WhyOab headingId="why-oab" />
              </aside>
            )}
          </div>
        </div>
      </main>
      <AccessFooter />
    </div>
  );
}

/** Objetivo: o que a pessoa quer resolver primeiro. "Continuar" só depois de escolher. */
function GoalStep({ initial, onNext }: { initial: SignupGoal | null; onNext: (goal: SignupGoal) => void }) {
  const [value, setValue] = useState<SignupGoal | null>(initial);
  return (
    <AccessCard labelledBy="welcome-title">
      <AccessHeading id="welcome-title" center title="O que você quer resolver primeiro no Orvya?">
        Escolha uma opção e começamos por ela.
      </AccessHeading>
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (value) onNext(value);
        }}
      >
        <fieldset className="welcome-goals">
          <legend className="sr-only">Objetivo</legend>
          {WELCOME_GOAL_KEYS.map((key) => {
            const goal = WELCOME_GOALS[key];
            return (
              <label key={key} className="welcome-goal">
                <input
                  type="radio"
                  name="welcome-goal"
                  value={key}
                  checked={value === key}
                  onChange={() => setValue(key)}
                />
                <span className="welcome-goal-icon" aria-hidden>
                  <Icon name={goal.icon} size="md" />
                </span>
                <span className="min-w-0">
                  <strong>{goal.title}</strong>
                  <small>{goal.text}</small>
                </span>
              </label>
            );
          })}
        </fieldset>
        <Button type="submit" size="lg" block disabled={!value}>
          Continuar
        </Button>
      </form>
    </AccessCard>
  );
}

/** Objetivo escolhido: os recursos do Orvya para ele. */
function GoalConfirmed({
  goal,
  onBack,
  onNext,
}: {
  goal: SignupGoal;
  onBack: () => void;
  onNext: () => void;
}) {
  const content = WELCOME_GOALS[goal];
  return (
    <AccessCard labelledBy="welcome-title">
      <div className="flex justify-center" aria-hidden>
        <Illustration name={content.illustration} size={88} />
      </div>
      <AccessHeading id="welcome-title" center title="Ótima escolha!">
        O Orvya tem o que você precisa para{' '}
        <strong className="font-medium text-primary-text">{content.purpose}</strong>.
      </AccessHeading>
      <ul className="welcome-list">
        <li className="welcome-list-title" aria-hidden>
          Com o Orvya, você conta com:
        </li>
        {content.features.map((feature) => (
          <li key={feature}>
            <Check size="xs" aria-hidden />
            {feature}
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-2">
        <Button size="lg" block autoFocus onClick={onNext}>
          Continuar
        </Button>
        <Button variant="link" className="self-center" onClick={onBack}>
          Escolher outro objetivo
        </Button>
      </div>
    </AccessCard>
  );
}

/** Por que informar a OAB: ao lado do cartão no computador; no celular, dentro dele, ao tocar no link. */
function WhyOab({ headingId }: { headingId?: string }) {
  return (
    <div className="welcome-why flex flex-col gap-5">
      <div>
        {/* Dentro do cartão (celular), o próprio link já é o título. */}
        {headingId && <h2 id={headingId}>Por que informar a OAB?</h2>}
        <ul>
          <li>
            <Check size="xs" aria-hidden />
            Os processos em que você atua chegam sozinhos, sem cadastrar um por um.
          </li>
          <li>
            <Check size="xs" aria-hidden />
            As publicações do DJEN em seu nome chegam ao Orvya em poucas horas, já com as dos últimos 15 dias.
          </li>
          <li>
            <Check size="xs" aria-hidden />O monitoramento começa junto, dentro do limite do seu plano.
          </li>
          <li>
            <Check size="xs" aria-hidden />A busca roda em segundo plano: você segue usando o Orvya enquanto
            ela acontece.
          </li>
        </ul>
      </div>
      <p className="welcome-tip">
        <strong>Dica:</strong> processos já cadastrados não se repetem, então dá para buscar de novo quando
        quiser em Monitor de buscas.
      </p>
    </div>
  );
}

/** OAB e UF; a busca só começa depois da conferência. "Fazer depois" mantém o lembrete no fim do menu. */
function OabStep({
  value,
  onChange,
  busy,
  onNext,
  onLater,
  onDecline,
}: {
  value: Oab;
  onChange: (value: Oab) => void;
  busy: boolean;
  onNext: () => void;
  onLater: () => void;
  onDecline: () => void;
}) {
  const [problems, setProblems] = useState<Partial<Oab>>({});
  const [why, setWhy] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = welcomeOabSchema.safeParse(value);
    if (!parsed.success) {
      setProblems(
        Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message])),
      );
      return;
    }
    onChange(parsed.data);
    onNext();
  };
  return (
    <AccessCard labelledBy="welcome-title">
      <AccessHeading id="welcome-title" title="Traga seus processos e suas publicações">
        Informe a sua OAB: o Orvya procura os processos em que você atua e passa a acompanhar as suas
        publicações no DJEN.
      </AccessHeading>
      <form noValidate className="flex flex-col gap-4" onSubmit={submit}>
        <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-3">
          <Field htmlFor="welcome-oab" label="Número da OAB" required error={problems.oabNumber}>
            <TextInput
              id="welcome-oab"
              inputMode="numeric"
              autoComplete="off"
              autoFocus
              placeholder="Ex.: 123456"
              maxLength={12}
              value={value.oabNumber}
              disabled={busy}
              onChange={(event) => {
                onChange({ ...value, oabNumber: event.target.value });
                setProblems((current) => ({ ...current, oabNumber: undefined }));
              }}
            />
          </Field>
          <Field htmlFor="welcome-uf" label="UF" required error={problems.oabUf}>
            <Select
              id="welcome-uf"
              value={value.oabUf}
              disabled={busy}
              placeholder="UF"
              options={UFS.map((uf) => ({ value: uf, label: uf }))}
              onChange={(event) => {
                onChange({ ...value, oabUf: event.target.value });
                setProblems((current) => ({ ...current, oabUf: undefined }));
              }}
            />
          </Field>
        </div>
        <Button
          variant="link"
          size="inline"
          className="welcome-why-toggle self-start"
          aria-expanded={why}
          aria-controls="welcome-why-inline"
          onClick={() => setWhy(!why)}
        >
          Por que informar a OAB?
        </Button>
        {why && (
          <div id="welcome-why-inline" className="welcome-why-toggle">
            <WhyOab />
          </div>
        )}
        <Button type="submit" size="lg" block disabled={busy}>
          Buscar meus processos
        </Button>
      </form>
      <Banner tone="gray">
        Prefere deixar para depois? O lembrete fica no fim do menu, e a busca pela OAB também está em Monitor
        de buscas.
      </Banner>
      <div className="access-actions">
        <Button variant="link" className="px-0" disabled={busy} onClick={onLater}>
          Fazer depois
        </Button>
        <Button variant="link" className="px-0" loading={busy} onClick={onDecline}>
          Não tenho OAB
        </Button>
      </div>
    </AccessCard>
  );
}

/** Conferência antes da busca: o nome da conta e a inscrição informada. */
function ConfirmStep({
  name,
  oab,
  working,
  failure,
  onBack,
  onConfirm,
}: {
  name: string;
  oab: Oab;
  working: boolean;
  failure: string;
  onBack: () => void;
  onConfirm: () => void;
}) {
  return (
    <AccessCard labelledBy="welcome-title">
      <AccessHeading id="welcome-title" center title="Está tudo certo com estes dados?">
        Vamos procurar os processos ligados a esta inscrição e acompanhar as publicações dela no Diário de
        Justiça Eletrônico Nacional.
      </AccessHeading>
      <div className="welcome-identity">
        <CircleCheck size="md" aria-hidden />
        <div className="min-w-0">
          <strong>{name}</strong>
          <span>
            OAB {oab.oabNumber}/{oab.oabUf}
          </span>
        </div>
      </div>
      {failure && <Banner tone="danger">{failure}</Banner>}
      {working ? (
        <div className="welcome-working" role="status">
          <InlineSpinner />
          Preparando a sua conta…
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Button size="lg" block autoFocus onClick={onConfirm}>
            Confirmar e buscar
          </Button>
          <Button variant="link" className="self-center" onClick={onBack}>
            Corrigir a OAB
          </Button>
        </div>
      )}
    </AccessCard>
  );
}

/** Convite de uma pessoa da equipe; o perfil e as permissões ficam para Configurações › Acesso. */
function TeamStep({ onDone }: { onDone: () => void }) {
  const preview = useAccessPreview();
  const me = useMe();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [problems, setProblems] = useState<Partial<Record<'name' | 'email' | 'form', string>>>({});
  const limits = me.plan?.limits;
  const full = !!limits && !!me.plan && limits.maxUsers > 0 && me.plan.usage.users >= limits.maxUsers;
  const invite = useMutation({
    mutationFn: () =>
      api.post('/office/members', {
        name: name.trim(),
        email: email.trim(),
        profile: 'COLLABORATOR',
        isAdmin: false,
        canAccessFinancial: false,
        canAccessHonoraries: false,
      }),
    onSuccess: () => {
      toast.success(`Convite enviado para ${email.trim()}.`);
      void queryClient.invalidateQueries({ queryKey: ['office'] });
      onDone();
    },
    onError: (error) => {
      const fields = error instanceof ApiError && error.code === 'VALIDATION_ERROR' ? error.fieldErrors : {};
      setProblems(
        fields.name || fields.email
          ? { name: fields.name, email: fields.email }
          : { form: errorMessage(error) },
      );
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (invite.isPending) return;
    const found = {
      name: name.trim().length < 2 ? 'Informe o nome da pessoa.' : undefined,
      email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? undefined : 'Confira o e-mail.',
    };
    if (found.name || found.email) {
      setProblems(found);
      return;
    }
    setProblems({});
    if (preview) return onDone();
    invite.mutate();
  };
  return (
    <AccessCard labelledBy="welcome-title">
      <AccessHeading id="welcome-title" center title="Traga a sua equipe para o Orvya">
        Convide quem trabalha com você para dividir processos, prazos, tarefas e a agenda.
      </AccessHeading>
      {full ? (
        <>
          <Banner tone="info">
            O seu plano permite {limits!.maxUsers} {limits!.maxUsers === 1 ? 'usuário' : 'usuários'}. Para
            chamar mais gente, veja os planos em{' '}
            <Link className="access-inline-link" to="/app/plan">
              Plano de uso
            </Link>
            .
          </Banner>
          <Button size="lg" block onClick={onDone}>
            Continuar
          </Button>
        </>
      ) : (
        <form noValidate className="flex flex-col gap-4" onSubmit={submit}>
          <Field htmlFor="team-name" label="Nome" required error={problems.name}>
            <TextInput
              id="team-name"
              autoComplete="off"
              autoFocus
              placeholder="Nome da pessoa"
              maxLength={120}
              value={name}
              disabled={invite.isPending}
              onChange={(event) => {
                setName(event.target.value);
                setProblems({});
              }}
            />
          </Field>
          <Field htmlFor="team-email" label="E-mail" required error={problems.email}>
            <TextInput
              id="team-email"
              type="email"
              autoComplete="off"
              placeholder="pessoa@escritorio.com.br"
              value={email}
              disabled={invite.isPending}
              onChange={(event) => {
                setEmail(event.target.value);
                setProblems({});
              }}
            />
          </Field>
          <p className="access-legal">
            Depois, você convida mais pessoas e ajusta o que cada uma acessa em Configurações › Acesso.
          </p>
          {problems.form && <Banner tone="danger">{problems.form}</Banner>}
          <Button type="submit" size="lg" block loading={invite.isPending}>
            Enviar convite
          </Button>
          <Button variant="link" className="self-center" disabled={invite.isPending} onClick={onDone}>
            Continuar sem convidar
          </Button>
        </form>
      )}
    </AccessCard>
  );
}

/** Tela final: a dica do objetivo, a busca pela OAB (ou o limite de monitoramento do plano) e o atalho. */
function DoneStep({ goal, oab }: { goal: SignupGoal | null; oab: Oab | null }) {
  const preview = useAccessPreview();
  const me = useMe();
  const perms = usePerms();
  const navigate = useNavigate();
  const content = goal ? WELCOME_GOALS[goal] : null;
  // Atalho do objetivo, ou a Área de trabalho quando a função está fora do plano.
  const target = content && (!content.feature || perms.feature(content.feature)) ? content : null;
  const search = useQuery({
    queryKey: ['onboarding', 'welcome-oab', me.tenant!.id, me.user.id],
    queryFn: async ({ signal }) =>
      (
        await api.get<{ search: SearchProgress | null }>('/lawsuit-monitors/welcome-oab', undefined, {
          signal,
        })
      ).search,
    enabled: !!oab && !preview,
    refetchInterval: (query) => {
      const value = query.state.data;
      return value && (value.pending || ['QUEUED', 'RUNNING'].includes(value.status)) ? 4000 : false;
    },
  });
  const progress = search.data;
  const running = !progress || progress.pending || ['QUEUED', 'RUNNING'].includes(progress.status);
  const monitored = me.plan?.limits.monitoredLawsuits ?? 0;
  const trial = me.tenant?.trialDaysLeft != null;
  return (
    <AccessCard labelledBy="welcome-title">
      <span className="welcome-badge" data-tone="success" aria-hidden>
        <Check size="lg" />
      </span>
      <AccessHeading id="welcome-title" center title="Seu Orvya está pronto para usar" />
      {content && <p className="welcome-box">{content.tip}</p>}
      {oab ? (
        <p className="welcome-box" role="status" aria-live="polite">
          {running ? (
            <>
              Estamos buscando os processos da{' '}
              <strong>
                OAB {oab.oabNumber}/{oab.oabUf}
              </strong>
              {progress?.found ? `: ${progress.found} encontrados até agora` : ''}. Eles aparecem em Processos
              assim que chegarem.
            </>
          ) : progress?.status === 'FAILED' ? (
            <>
              A busca pela{' '}
              <strong>
                OAB {oab.oabNumber}/{oab.oabUf}
              </strong>{' '}
              precisa de atenção. Veja os detalhes em Monitor de buscas.
            </>
          ) : (
            <>
              Busca concluída{progress.errorCode === 'SEARCH_PARTIAL' ? ' em parte' : ''}:{' '}
              <strong>
                {progress.imported}{' '}
                {progress.imported === 1 ? 'processo adicionado' : 'processos adicionados'}
              </strong>{' '}
              a partir da OAB {oab.oabNumber}/{oab.oabUf}.
              {progress.errorMessage ? ` ${progress.errorMessage}` : ''}
            </>
          )}{' '}
          As publicações do DJEN em seu nome, já com as dos últimos 15 dias, chegam em poucas horas, em
          Publicações.
        </p>
      ) : (
        monitored > 0 && (
          <p className="welcome-box">
            {trial ? 'No teste grátis' : 'No seu plano'}, você monitora até{' '}
            <strong>{monitored.toLocaleString('pt-BR')} processos</strong> nos tribunais e recebe os
            andamentos novos automaticamente.
          </p>
        )
      )}
      <Button
        size="lg"
        block
        autoFocus
        onClick={() => !preview && navigate(target ? target.to : '/app/workspace', { replace: true })}
      >
        {target ? target.cta : 'Abrir o Orvya'}
      </Button>
    </AccessCard>
  );
}
