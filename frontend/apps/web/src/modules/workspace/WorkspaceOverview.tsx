import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { WorkspaceCalendar, WorkspaceSummary } from '@orvya/shared';
import { Button, Icon, type IconName, MiniCalendar, PageTitle, Panel, Skeleton, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { APP_NAV_ICONS } from '@/layouts/navIcons';
import { api, errorMessage } from '@/lib/api';
import { runPath, startDeadlineRun, type RunScope } from '@/modules/activities/deadlineRun';
import { addDaysIso, todayIso } from '@/lib/format';
import { cn } from '@orvya/ui/lib/utils';
import { useMe, usePerms } from '@/lib/auth';
import { useFolderCounts, useOdsignEnabled } from '@/modules/odsign/api';
import { ChargesOverview } from './ChargesOverview';
import { useCompletedEnvelopes } from './useCompletedEnvelopes';

interface Metric {
  label: string;
  /** Explicação da métrica, mostrada como dica ao passar o mouse. */
  description: string;
  value?: number;
  to?: string;
  /** Número em vermelho quando há algo a resolver (valor > 0). */
  alert?: boolean;
  dangerHover?: boolean;
  /** Ação ao lado do número (ex.: "Começar" o modo prazo), fora do link da linha. */
  action?: ReactNode;
}

/** Linha de uma métrica: rótulo à esquerda e o número de 14 px à direita, sem seta; a descrição fica na dica. */
function MetricCard({
  label,
  description,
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
  const body = (
    <>
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className={cn('min-w-0 flex-1 truncate text-sm text-foreground', hoverColor)}>{label}</span>
        {loading ? (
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
        )}
      </span>
    </>
  );
  // Linhas de 24 px, sem divisórias, para o card ficar com a altura dos cards do Financeiro; o hover destaca o número e o texto.
  const className =
    'group/metric flex h-6 min-w-0 items-center gap-3 rounded-control-md pr-1 text-left no-underline pointer-coarse:h-8';
  const row =
    to && !loading ? (
      <Link
        to={to}
        title={description}
        className={cn(
          className,
          rowLink,
          action && 'flex-1',
          dangerHover ? 'hover:text-destructive' : 'hover:text-foreground',
        )}
      >
        {body}
      </Link>
    ) : (
      <div className={cn(className, action && 'flex-1')} title={description}>
        {body}
      </div>
    );
  return action ? (
    <div className="flex min-w-0 items-center gap-2">
      {row}
      {action}
    </div>
  ) : (
    row
  );
}

/**
 * "Começar": percorre as atividades do cartão uma a uma (modo prazo), com a ficha do processo ou do atendimento atrás
 * e a barra no topo do painel da atividade.
 */
function StartRun({ scope, count }: { scope: RunScope; count?: number }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!count) return null;
  return (
    <Button
      variant="link"
      size="xs"
      className="h-6 shrink-0 px-0"
      loading={busy}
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
    >
      Começar
    </Button>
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

/** Cards e mini calendário; `children` (a lista de atividades) ocupa a linha inteira abaixo deles. */
export function WorkspaceOverview({ children }: { children?: ReactNode }) {
  const navigate = useNavigate();
  const perms = usePerms();
  const me = useMe();
  const firstName = (me.user.nickname || me.user.name).split(/\s+/)[0];
  const charges = perms.can('financial.access');
  const today = todayIso();
  const summary = useQuery({
    queryKey: ['workspace', 'summary'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<WorkspaceSummary>('/workspace/summary', undefined, { signal }),
  });
  const [month, setMonth] = useState(today.slice(0, 7));
  const calendar = useQuery({
    queryKey: ['workspace', 'calendar', month],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<WorkspaceCalendar>('/workspace/calendar', { month }, { signal }),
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
  return (
    // A saudação e a lista de atividades ocupam linhas inteiras; os cards e o calendário ficam lado a lado.
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-6 gap-y-4 min-[901px]:grid-cols-[minmax(0,1fr)_280px] min-[901px]:grid-rows-[auto_auto_1fr]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 min-[901px]:col-span-2">
        {/* Saudação toda no cinza-escuro do texto, sem o nome em azul (15/12/2026); peso 600, o padrão do título. */}
        <PageTitle>
          {greeting()}, {firstName}
        </PageTitle>
      </div>
      <section
        className="@container flex min-w-0 flex-col gap-6 min-[901px]:col-start-1 min-[901px]:row-start-2"
        aria-label="Resumo da área de trabalho"
      >
        {summary.isError ? (
          <ErrorCard error={summary.error} onRetry={() => summary.refetch()} />
        ) : (
          <div className="grid grid-cols-1 items-stretch gap-4 @2xl:grid-cols-3" aria-busy={loading}>
            <SummaryBlock title="Compromissos" icon={APP_NAV_ICONS.calendar}>
              <MetricCard
                loading={loading}
                label="Hoje"
                description="Compromissos marcados para hoje"
                value={s?.commitments.today}
                to={`/app/calendar?view=list&date=${today}&from=${today}&to=${today}`}
                action={<StartRun scope="today" count={s?.commitments.today} />}
              />
              <MetricCard
                loading={loading}
                alert
                dangerHover
                label="Atrasados"
                description="Prazos e atividades que já venceram"
                value={s?.commitments.overdue}
                to="/app/calendar?view=list&status=OVERDUE"
                action={<StartRun scope="overdue" count={s?.commitments.overdue} />}
              />
              <MetricCard
                loading={loading}
                label="Próximos 7 dias"
                description="Agenda da próxima semana"
                value={s?.commitments.next7Days}
                to={`/app/calendar?view=list&date=${addDaysIso(today, 1)}&from=${addDaysIso(today, 1)}&to=${addDaysIso(today, 7)}`}
              />
            </SummaryBlock>
            <SummaryBlock title="Processos" icon={APP_NAV_ICONS.matters}>
              <MetricCard
                loading={loading}
                label="Andamentos hoje"
                description="Processos com novos andamentos hoje"
                value={s?.matters.newMovementsToday}
                to={matters('ALL', { kind: 'LAST_MOVEMENT', from: today, to: today })}
              />
              <MetricCard
                loading={loading}
                label="Parados há 30 dias"
                description="Ativos sem novos andamentos em 30 dias"
                value={s?.matters.withoutMovements30dActive}
                to={matters('ACTIVE', { kind: 'NO_MOVEMENT', from: addDaysIso(today, -30), to: today })}
              />
              <MetricCard
                loading={loading}
                label="Parados há 60 dias"
                description="Ativos sem novos andamentos em 60 dias"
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
                  description="Enviados e aguardando a assinatura dos destinatários"
                  value={envelopeCounts.data?.progress}
                  to="/app/odsign?situacao=progress"
                />
                <MetricCard
                  loading={completed.isLoading}
                  label="Concluídos hoje"
                  description="Envelopes concluídos hoje, com todas as assinaturas"
                  value={completed.data?.today}
                  to="/app/odsign?situacao=completed"
                />
                <MetricCard
                  loading={completed.isLoading}
                  label="Concluídos na semana"
                  description="Concluídos desde domingo"
                  value={completed.data?.week}
                  to="/app/odsign?situacao=completed"
                />
              </SummaryBlock>
            )}
          </div>
        )}
        {charges && <ChargesOverview />}
      </section>
      {/* No celular o calendário vai para depois da lista de atividades: o conteúdo principal vem primeiro. */}
      <aside
        className="flex min-w-0 flex-col items-center gap-1 justify-self-center max-[900px]:order-last min-[901px]:col-start-2 min-[901px]:row-start-2 min-[901px]:justify-self-auto"
        aria-label="Mini calendário"
      >
        <Panel className="flex h-87 w-full max-w-[280px] flex-col items-center justify-start border-none bg-transparent pt-0 pb-2 [&_.rdp-root]:pt-0 [&_[role=status]]:text-base [&_[role=status]]:font-normal [&_.rdp-button_previous:hover]:bg-transparent! [&_.rdp-button_next:hover]:bg-transparent! [&_.rdp-chevron]:size-4.5">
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
      </aside>
      <div className="min-w-0 min-[901px]:col-span-2 min-[901px]:col-start-1 min-[901px]:row-start-3">
        {children}
      </div>
    </div>
  );
}
