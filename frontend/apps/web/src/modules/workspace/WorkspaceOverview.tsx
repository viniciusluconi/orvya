import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { WorkspaceCalendar, WorkspaceSummary } from '@orvya/shared';
import {
  Button,
  Icon,
  IconButton,
  type IconName,
  MiniCalendar,
  PageTitle,
  Panel,
  Skeleton,
  useToast,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { APP_NAV_ICONS } from '@/layouts/navIcons';
import { api, errorMessage } from '@/lib/api';
import { runPath, startDeadlineRun, type RunScope } from '@/modules/activities/deadlineRun';
import { addDaysIso, plural, todayIso } from '@/lib/format';
import { cn } from '@orvya/ui/lib/utils';
import { useMe, usePerms } from '@/lib/auth';
import { useFolderCounts, useOdsignEnabled } from '@/modules/odsign/api';
import { ChargesOverview } from './ChargesOverview';
import { HomeBlocksModal } from './HomeBlocksModal';
import { resolveLayout, showBlock } from './homeLayout';
import { RailCommitments, RailLine, RailMatters, RailSignatures } from './SummaryRail';
import { useCompletedEnvelopes } from './useCompletedEnvelopes';
import { WorkspaceLayout } from './WorkspaceLayout';

interface Metric {
  label: string;
  value?: number;
  to?: string;
  /** Número em vermelho quando há algo a resolver (valor > 0). */
  alert?: boolean;
  dangerHover?: boolean;
  /** Ação antes do número (ex.: o play que começa o modo prazo), fora do link da linha. */
  action?: ReactNode;
}

/** Linha de uma métrica: rótulo à esquerda e o número de 14 px à direita, sem seta e sem dica. */
function MetricCard({
  label,
  value,
  to,
  alert,
  dangerHover,
  loading,
  action,
}: Metric & { loading?: boolean }) {
  // Cores só pelos tokens do tema: o texto em destaque é o `foreground` (Marinho no claro, branco no escuro).
  const hoverColor = dangerHover
    ? 'group-hover/metric:text-destructive'
    : 'group-hover/metric:text-foreground';
  // Número de 14 px; com ação (o play do modo prazo), ela fica logo antes dele.
  const number = loading ? (
    <Skeleton height={16} width={24} />
  ) : (
    <strong
      className={cn(
        'shrink-0 text-sm font-normal tabular-nums',
        alert && value ? 'text-destructive' : 'text-foreground',
        hoverColor,
      )}
    >
      {value?.toLocaleString('pt-BR') ?? '—'}
    </strong>
  );
  const labelText = (
    <span className={cn('min-w-0 flex-1 truncate text-sm text-foreground', hoverColor)}>{label}</span>
  );
  // Linhas de 24 px, sem divisórias, para o card ficar com a altura dos cards do Financeiro; o hover destaca o número e o texto.
  const className =
    'group/metric flex h-6 min-w-0 items-center gap-3 rounded-control-md pr-1 text-left no-underline pointer-coarse:h-8';
  const linkHover = dangerHover ? 'hover:text-destructive' : 'hover:text-foreground';
  if (action) {
    // Com ação: o link cobre a linha inteira (::after) e o botão fica acima dele, entre o rótulo e o número, sem
    // botão dentro de link.
    const linked = to && !loading;
    return (
      <div className={cn(className, 'relative gap-2')}>
        {linked ? (
          <Link
            to={to}
            className={cn(
              'min-w-0 flex-1 truncate no-underline outline-none after:absolute after:inset-0 after:rounded-control-md focus-visible:after:ring-2 focus-visible:after:ring-ring',
              linkHover,
            )}
          >
            {labelText}
          </Link>
        ) : (
          labelText
        )}
        <span className="relative z-10 flex shrink-0 items-center">{action}</span>
        {number}
      </div>
    );
  }
  const body = (
    <span className="flex min-w-0 flex-1 items-baseline gap-2">
      {labelText}
      {number}
    </span>
  );
  return to && !loading ? (
    <Link to={to} className={cn(className, rowLink, linkHover)}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

/**
 * Play ("Começar"): percorre as atividades do cartão uma a uma (modo prazo), com a ficha do processo ou do atendimento atrás
 * e a barra no topo do painel da atividade.
 */
function StartRun({ scope, count }: { scope: RunScope; count?: number }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!count) return null;
  return (
    <Button
      variant="icon-link"
      size="icon-xs"
      // Triângulo cheio de 12 px na cor do texto (24/12/2026, pedido do dono; antes, contorno azul de 16 px).
      className="size-6 shrink-0 text-foreground! hover:opacity-70 [&_:is(svg,[data-symbol])]:size-3! [&_[data-symbol=play]>svg]:fill-current"
      loading={busy}
      icon={<Icon name="play" aria-hidden />}
      title={scope === 'today' ? 'Começar as atividades de hoje' : 'Começar as atividades atrasadas'}
      aria-label={scope === 'today' ? 'Começar as atividades de hoje' : 'Começar as atividades atrasadas'}
      onClick={async () => {
        setBusy(true);
        try {
          const returnTo = `${window.location.pathname}${window.location.search}`;
          const run = await startDeadlineRun(scope, returnTo);
          if (run) navigate(runPath(run, 0));
          else toast.info('Nada para percorrer agora.');
        } catch (error) {
          toast.error(errorMessage(error));
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}

const rowLink = 'outline-none focus-visible:ring-2 focus-visible:ring-ring';

/**
 * Card com borda: título e as métricas abaixo, sem o ícone de ajuda. Mesmo respiro dos cards do Financeiro (16 px nas
 * bordas e linha de título de 20 px), com 8 px até as métricas e 2 px entre elas.
 */
function SummaryBlock({ title, icon, children }: { title: string; icon: IconName; children: ReactNode }) {
  return (
    <Panel as="section" className="flex min-w-0 flex-col gap-2 p-4" aria-label={title}>
      <div className="flex h-5 min-w-0 items-center gap-1">
        <Icon name={icon} size="xs" className="text-muted-foreground" />
        <h2 className="m-0 min-w-0 truncate font-heading text-sm font-normal text-muted-foreground">
          {title}
        </h2>
      </div>
      <div className="flex flex-col gap-0.5">{children}</div>
    </Panel>
  );
}

/** Saudação pelo horário local: dia até 12h, tarde até 18h, noite no restante. */
function greeting(hour = new Date().getHours()) {
  return hour >= 5 && hour < 12 ? 'Bom dia' : hour >= 12 && hour < 18 ? 'Boa tarde' : 'Boa noite';
}

/** "Quarta-feira, 23 de dezembro": o dia de hoje ao lado da saudação. */
function todayLabel() {
  const label = new Date(`${todayIso()}T12:00:00Z`).toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/**
 * Bloco dos cards: compromissos, processos e assinaturas; três por linha ou, em lugar estreito, um por linha.
 * `rail`: na lateral, ao lado do conteúdo, o desenho com frases em azul (SummaryRail).
 */
function SummaryCards({ rail }: { rail: boolean }) {
  const today = todayIso();
  const summary = useQuery({
    queryKey: ['workspace', 'summary'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<WorkspaceSummary>('/workspace/summary', undefined, { signal }),
  });
  // Assinatura digital (ODSign), quando o módulo está ligado para o escritório.
  const odsign = useOdsignEnabled();
  const envelopeCounts = useFolderCounts(odsign);
  const completed = useCompletedEnvelopes(odsign);
  const s = summary.data;
  const loading = summary.isLoading;
  // Links para as listas de processos já filtradas.
  const matters = (
    status: 'ALL' | 'ACTIVE' | 'CLOSED',
    lastMovement: { kind: 'LAST_MOVEMENT' | 'NO_MOVEMENT'; from: string; to: string },
  ) => `/app/matters?${new URLSearchParams({ filters: JSON.stringify({ status, lastMovement }) })}`;
  if (summary.isError) return <ErrorCard error={summary.error} onRetry={() => summary.refetch()} />;
  if (rail)
    return (
      <section
        aria-label="Resumo da área de trabalho"
        className="grid grid-cols-1 items-start gap-4 @2xl:grid-cols-3"
      >
        <RailCommitments>
          <RailLine
            loading={loading}
            value={s?.commitments.today}
            one="para hoje"
            many="para hoje"
            to={`/app/calendar?view=list&date=${today}&from=${today}&to=${today}`}
            action={<StartRun scope="today" count={s?.commitments.today} />}
          />
          <RailLine
            loading={loading}
            alert
            value={s?.commitments.overdue}
            one="atrasado"
            many="atrasados"
            to="/app/calendar?view=list&status=OVERDUE"
            action={<StartRun scope="overdue" count={s?.commitments.overdue} />}
          />
          <RailLine
            loading={loading}
            value={s?.commitments.next7Days}
            one="nos próximos 7 dias"
            many="nos próximos 7 dias"
            to={`/app/calendar?view=list&date=${addDaysIso(today, 1)}&from=${addDaysIso(today, 1)}&to=${addDaysIso(today, 7)}`}
          />
        </RailCommitments>
        <RailMatters
          loading={loading}
          link={matters}
          today={s?.matters.newMovementsToday}
          still={{ 30: s?.matters.withoutMovements30dActive, 60: s?.matters.withoutMovements60dActive }}
        />
        {odsign && (
          <RailSignatures>
            <RailLine
              loading={envelopeCounts.isLoading}
              value={envelopeCounts.data?.progress}
              one="em curso"
              many="em curso"
              to="/app/odsign?situacao=progress"
            />
            <RailLine
              loading={completed.isLoading}
              value={completed.data?.today}
              one="concluído hoje"
              many="concluídos hoje"
              to="/app/odsign?situacao=completed"
            />
            <RailLine
              loading={completed.isLoading}
              value={completed.data?.week}
              one="concluído na semana"
              many="concluídos na semana"
              to="/app/odsign?situacao=completed"
            />
          </RailSignatures>
        )}
      </section>
    );
  return (
    <section aria-label="Resumo da área de trabalho">
      <div className="grid grid-cols-1 items-stretch gap-4 @2xl:grid-cols-3" aria-busy={loading}>
        <SummaryBlock title="Compromissos" icon={APP_NAV_ICONS.calendar}>
          <MetricCard
            loading={loading}
            label="Hoje"
            value={s?.commitments.today}
            to={`/app/calendar?view=list&date=${today}&from=${today}&to=${today}`}
            action={<StartRun scope="today" count={s?.commitments.today} />}
          />
          <MetricCard
            loading={loading}
            alert
            dangerHover
            label="Atrasados"
            value={s?.commitments.overdue}
            to="/app/calendar?view=list&status=OVERDUE"
            action={<StartRun scope="overdue" count={s?.commitments.overdue} />}
          />
          <MetricCard
            loading={loading}
            label="Próximos 7 dias"
            value={s?.commitments.next7Days}
            to={`/app/calendar?view=list&date=${addDaysIso(today, 1)}&from=${addDaysIso(today, 1)}&to=${addDaysIso(today, 7)}`}
          />
        </SummaryBlock>
        <SummaryBlock title="Processos" icon={APP_NAV_ICONS.matters}>
          <MetricCard
            loading={loading}
            label="Andamentos hoje"
            value={s?.matters.newMovementsToday}
            to={matters('ALL', { kind: 'LAST_MOVEMENT', from: today, to: today })}
          />
          <MetricCard
            loading={loading}
            label="Parados há 30 dias"
            value={s?.matters.withoutMovements30dActive}
            to={matters('ACTIVE', { kind: 'NO_MOVEMENT', from: addDaysIso(today, -30), to: today })}
          />
          <MetricCard
            loading={loading}
            label="Parados há 60 dias"
            value={s?.matters.withoutMovements60dActive}
            to={matters('ACTIVE', { kind: 'NO_MOVEMENT', from: addDaysIso(today, -60), to: today })}
          />
        </SummaryBlock>
        {odsign && (
          // Rótulos curtos como os dos cards ao lado: com "Envelopes" em cada linha, quebravam em telas de 1366 a 1536 px.
          <SummaryBlock title="Assinatura digital" icon={APP_NAV_ICONS.signatures}>
            <MetricCard
              loading={envelopeCounts.isLoading}
              label="Em curso"
              value={envelopeCounts.data?.progress}
              to="/app/odsign?situacao=progress"
            />
            <MetricCard
              loading={completed.isLoading}
              label="Concluídos hoje"
              value={completed.data?.today}
              to="/app/odsign?situacao=completed"
            />
            <MetricCard
              loading={completed.isLoading}
              label="Concluídos na semana"
              value={completed.data?.week}
              to="/app/odsign?situacao=completed"
            />
          </SummaryBlock>
        )}
      </div>
    </section>
  );
}

/** "qui., 24 de dezembro": o dia na lista ao lado do calendário. */
const dayLabel = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('pt-BR', {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });

/**
 * Bloco do calendário. Em lugar estreito, só o mês, como na lateral; com largura, os próximos dias com compromissos do mês
 * aberto aparecem ao lado, para o espaço não ficar vazio.
 */
function CalendarBlock() {
  const navigate = useNavigate();
  const today = todayIso();
  const [month, setMonth] = useState(today.slice(0, 7));
  const calendar = useQuery({
    queryKey: ['workspace', 'calendar', month],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<WorkspaceCalendar>('/workspace/calendar', { month }, { signal }),
  });
  const next = Object.entries(calendar.data?.days ?? {})
    .filter(([iso, count]) => count > 0 && iso >= today && iso.startsWith(month))
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(0, 10);
  return (
    <section
      className="flex min-w-0 items-start justify-center gap-8 @[560px]/block:justify-start"
      aria-label="Mini calendário"
    >
      <Panel className="flex h-87 w-full max-w-[280px] shrink-0 flex-col items-center justify-start border-none bg-transparent pt-0 pb-2 [&_.rdp-root]:pt-0 [&_[role=status]]:text-base [&_[role=status]]:font-normal [&_.rdp-button_previous:hover]:bg-transparent! [&_.rdp-button_next:hover]:bg-transparent! [&_.rdp-chevron]:size-4.5">
        <MiniCalendar
          size="lg"
          value={today}
          counts={calendar.data?.days}
          showMonthCount={false}
          onMonthChange={setMonth}
          onSelect={(date) => navigate(`/app/calendar?view=week&date=${date}`)}
        />
        <Link
          to="/app/calendar"
          className="flex items-center gap-1 self-end px-3 py-1 text-xs text-muted-foreground hover:text-foreground"
        >
          Mostrar agenda completa
        </Link>
      </Panel>
      <div className="hidden min-w-0 flex-1 pt-3 @[560px]/block:block">
        <h2 className="m-0 mb-2 font-heading text-sm font-normal text-muted-foreground">
          Próximos dias com compromissos
        </h2>
        {calendar.isLoading ? (
          <Skeleton height={32} count={4} />
        ) : next.length ? (
          <ul className="m-0 grid list-none grid-cols-1 gap-x-8 p-0 @[900px]/block:grid-cols-2">
            {next.map(([iso, count]) => (
              <li key={iso} className="min-w-0 border-b border-border">
                <Link
                  to={`/app/calendar?view=list&date=${iso}&from=${iso}&to=${iso}`}
                  className={cn(
                    'flex h-10 min-w-0 items-center justify-between gap-3 text-sm text-foreground no-underline hover:text-primary',
                    rowLink,
                  )}
                >
                  <span className="min-w-0 truncate">{iso === today ? 'Hoje' : dayLabel(iso)}</span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {plural(count, 'compromisso', 'compromissos')}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 text-sm text-muted-foreground">
            {calendar.isError
              ? 'Não foi possível carregar os compromissos.'
              : 'Nenhum compromisso daqui até o fim do mês.'}
          </p>
        )}
      </div>
    </section>
  );
}

/**
 * Início: a saudação com o botão dos blocos e os blocos nos lugares que a pessoa escolheu. `activities` é a lista de
 * atividades; `pinActivities` a mantém na página quando o endereço pede uma lista de tarefas ou a lixeira.
 */
export function WorkspaceOverview({
  activities,
  pinActivities,
}: {
  activities: ReactNode;
  pinActivities?: boolean;
}) {
  const perms = usePerms();
  const me = useMe();
  const firstName = (me.user.nickname || me.user.name).split(/\s+/)[0];
  const canFinance = perms.can('financial.access');
  const [choosing, setChoosing] = useState(false);
  const saved = resolveLayout(me.preferences?.widgetsConfig, me.user.id, canFinance);
  const layout = pinActivities ? showBlock(saved, 'activities') : saved;
  return (
    <>
      <WorkspaceLayout
        layout={layout}
        heading={
          <div className="flex items-center gap-3">
            {/* Saudação de 20 px no peso 600, com o dia ao lado, na mesma linha de base (23/12/2026, pedido do dono). */}
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
              <PageTitle className="min-w-0 text-xl leading-7 font-semibold">
                {greeting()}, {firstName}
              </PageTitle>
              <span className="text-sm text-muted-foreground">{todayLabel()}</span>
            </div>
            {/* Só o ícone, sem fundo em nenhum estado, encostado no fim da página (23/12/2026, pedido do dono). */}
            <IconButton
              label="Personalizar"
              variant="ghost"
              size="icon-sm"
              aria-haspopup="dialog"
              className="no-fill ml-auto shrink-0 justify-end border-r-0 bg-transparent! pr-0 text-secondary-foreground hover:bg-transparent! hover:text-foreground active:bg-transparent! aria-expanded:bg-transparent!"
              onClick={() => setChoosing(true)}
            >
              <Icon name="th-large" aria-hidden />
            </IconButton>
          </div>
        }
        blocks={{
          // Só ao lado do conteúdo: sozinha na linha, a lateral ocupa a largura toda e os cards são os de sempre.
          summary: <SummaryCards rail={layout.side.includes('summary') && layout.main.length > 0} />,
          finance: <ChargesOverview />,
          activities,
          calendar: <CalendarBlock />,
        }}
      />
      {choosing && (
        <HomeBlocksModal layout={saved} canFinance={canFinance} onClose={() => setChoosing(false)} />
      )}
    </>
  );
}
