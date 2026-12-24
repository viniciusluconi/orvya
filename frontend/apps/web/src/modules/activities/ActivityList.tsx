import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  Avatar,
  AvatarStack,
  Badge,
  Checkbox,
  Icon,
  rowActionsClass,
  RowActionButton,
  useConfirm,
  useToast,
} from '@orvya/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { useQuickAdd } from '@/app/quickAdd';
import { api, errorMessage } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import { addDaysIso, dateTime, todayIso } from '@/lib/format';
import { useMembers } from '@/lib/lookups';
import { ResponsibleEditor, ScheduleButton } from './ActivityOverlay';
import { activityPermissions, SelectionHeaderCheckbox, useActivitySelection } from './ActivityBulk';
import { completeActivity, useCompletionPrompt } from './ActivityCompletion';
import {
  TYPE_NOUN,
  invalidateActivities,
  reopenConfirm,
  rescheduleActivity,
  responsibleName,
  whenLabel,
  type Activity,
} from './api';
import { ResponsibleAvatar } from './ResponsibleAvatar';
import { ActivityResult } from './ActivityResult';
import { ActivityCompletionButton } from './ActivityCompletionButton';
import { cn } from '@orvya/ui/lib/utils';
import { formatCnj } from '@orvya/shared';

const textSmBold = 'text-sm font-normal text-muted-foreground max-md:col-start-2';
type Completion = {
  phase: 'checking' | 'leaving' | 'hidden';
  height: number;
  version: number;
  direction: 'complete' | 'reopen';
};
const returningActivities = new Set<string>();
const pause = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

/** Linhas compartilhadas pela Área de trabalho, pela Agenda em lista e pelas atividades dos processos. */
/** `plain` (Área de trabalho): data em peso regular, sem caixa alta. */
const MONTHS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

/** Hoje e amanhã por extenso ("Hoje, 10 Dez 2026"); as outras datas como vieram (dd/mm/aaaa). */
function dayText(day: string) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(day);
  if (!m) return day;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const today = todayIso();
  const prefix = iso === today ? 'Hoje' : iso === addDaysIso(today, 1) ? 'Amanhã' : null;
  return prefix ? `${prefix}, ${Number(m[1])} ${MONTHS[Number(m[2]) - 1]} ${m[3]}` : day;
}

/** Data e hora da linha, cada uma com o seu ícone pequeno (calendário e relógio), uma embaixo da outra. */
function WhenCell({ label }: { label: string }) {
  if (!label) return <>Sem data</>;
  const [rawDay, ...rest] = label.split(' ');
  const day = dayText(rawDay);
  const hour = rest.join(' ');
  const line = 'inline-flex items-center gap-1 whitespace-nowrap';
  const icon = 'size-3! shrink-0 opacity-80';
  return (
    <span className="inline-flex flex-col">
      <span className={line}>
        <Icon name="calendar-alt" aria-hidden className={icon} />
        {day}
      </span>
      {hour && (
        <span className={line}>
          <Icon name="clock" aria-hidden className={icon} />
          {hour}
        </span>
      )}
    </span>
  );
}

/** Colunas das linhas (e da linha de títulos): o círculo de concluir, a atividade, a data e os responsáveis. */
const ROW_GRID =
  'grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1 px-[var(--space-4)] md:grid-cols-[auto_minmax(0,1fr)_180px_11rem] md:gap-2 min-[1101px]:grid-cols-[auto_minmax(0,1fr)_190px_11rem]';

/** O mesmo, pela largura do bloco do Início (`@container/block`) em que a lista está, e não pela da tela. */
const ROW_GRID_ADAPTIVE =
  'grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1 px-[var(--space-4)] @max-[340px]/block:px-1 @[600px]/block:grid-cols-[auto_minmax(0,1fr)_180px_11rem] @[600px]/block:gap-2 @[860px]/block:grid-cols-[auto_minmax(0,1fr)_190px_11rem]';

export function ActivityList({
  items,
  onOpen,
  plain,
  embedded,
  header,
  adaptive,
}: {
  items: Activity[];
  onOpen: (id: string) => void;
  plain?: boolean;
  /** Linha de títulos das colunas, no padrão dos cabeçalhos das tabelas (Agenda em lista, 17/12/2026). */
  header?: boolean;
  /** `embedded`: sem o quadro externo da lista, só divisórias, quando a seção da página já delimita a lista. */
  embedded?: boolean;
  /** Blocos do Início: a linha se arruma pela largura do bloco, para caber também na lateral. */
  adaptive?: boolean;
}) {
  const grid = adaptive ? ROW_GRID_ADAPTIVE : ROW_GRID;
  /** Em lugar estreito, do cabeçalho fica só a caixa de seleção com o nome da coluna. */
  const headHidden = adaptive ? '@max-[600px]/block:hidden' : 'max-md:hidden';
  const meta = plain
    ? cn(
        'text-sm font-normal text-muted-foreground',
        adaptive ? '@max-[600px]/block:col-start-2' : 'max-md:col-start-2',
      )
    : textSmBold;
  const me = useMe();
  const location = useLocation();
  const perms = usePerms();
  const selection = useActivitySelection();
  const quickAdd = useQuickAdd();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const askCompletion = useCompletionPrompt();
  const { name } = useMembers();
  const [completions, setCompletions] = useState<Record<string, Completion>>({});
  const mounted = useRef(true);
  const inFlight = useRef(new Set<string>());
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const refresh = () => invalidateActivities(qc);
  const act = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onMutate: () => toast.loading('Atualizando atividade…'),
    onSuccess: (message, _v, id) => {
      toast.success(typeof message === 'string' ? message : 'Atividade atualizada.', { id });
      refresh();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const transitionActivity = async (activity: Activity, height: number) => {
    if (inFlight.current.has(activity.id)) return;
    inFlight.current.add(activity.id);
    const direction = activity.status === 'OPEN' ? 'complete' : 'reopen';
    const input =
      direction === 'complete'
        ? await askCompletion(activity, (input) => completeActivity(activity.id, input))
        : null;
    if (direction === 'complete' ? !input : !(await confirm(reopenConfirm(activity)))) {
      inFlight.current.delete(activity.id);
      return;
    }
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const snapshot: Completion = { phase: 'checking', height, version: activity.version, direction };
    setCompletions((current) => ({ ...current, [activity.id]: snapshot }));
    const toastId = toast.loading(direction === 'reopen' ? 'Reabrindo atividade…' : 'Concluindo atividade…');
    try {
      await Promise.all([
        input ? Promise.resolve() : api.post(`/activities/${activity.id}/reopen`),
        pause(reducedMotion ? 0 : 1200),
      ]);
      if (mounted.current)
        setCompletions((current) => ({ ...current, [activity.id]: { ...snapshot, phase: 'leaving' } }));
      await pause(reducedMotion ? 0 : 450);
      if (mounted.current)
        setCompletions((current) => ({ ...current, [activity.id]: { ...snapshot, phase: 'hidden' } }));
      if (direction === 'reopen') {
        returningActivities.add(activity.id);
        setTimeout(() => returningActivities.delete(activity.id), 3000);
      }
      refresh();
      toast.success(direction === 'reopen' ? 'Atividade reaberta.' : 'Atividade concluída.', { id: toastId });
    } catch (error) {
      if (mounted.current)
        setCompletions((current) => {
          const next = { ...current };
          delete next[activity.id];
          return next;
        });
      toast.error(errorMessage(error), { id: toastId });
    } finally {
      inFlight.current.delete(activity.id);
    }
  };
  const row = (a: Activity) => {
    const savedCompletion = completions[a.id];
    const completion =
      savedCompletion &&
      !(savedCompletion.phase === 'hidden' && a.status === 'OPEN' && a.version > savedCompletion.version)
        ? savedCompletion
        : undefined;
    if (completion?.phase === 'hidden') return null;
    const reopening = completion?.direction === 'reopen';
    const displayStatus = completion ? (reopening ? 'OPEN' : 'DONE') : a.status;
    const allowed = activityPermissions(a, perms);
    const perm = { canEdit: allowed.canEdit && !completion, canComplete: allowed.canComplete && !completion };
    const isDone = a.status === 'DONE';
    const isCanceled = a.status === 'CANCELED';
    const isClosed = a.status !== 'OPEN';
    const late = a.overdue && !isClosed;
    const completionLabel = isClosed
      ? a.type === 'TASK' && isDone
        ? 'Marcar como não concluída'
        : `Reabrir ${TYPE_NOUN[a.type].noun}`
      : `Concluir ${TYPE_NOUN[a.type].noun}`;
    const participants = [...new Set(a.participantIds)].filter((id) => id !== a.responsibleId);
    const params = new URLSearchParams(location.search);
    params.set('activity', a.id);
    // Registro: sem concluir; mostra quem inseriu e quando.
    const isRecord = a.type === 'RECORD';
    return (
      <li
        key={a.id}
        data-completion={completion?.phase}
        aria-busy={!!completion || undefined}
        style={
          completion ? ({ '--completion-row-height': `${completion.height}px` } as CSSProperties) : undefined
        }
        className={cn(
          'group/row',
          grid,
          'min-h-[var(--size-table-row-h)] border-b border-border py-3 focus-within:bg-list-hover hover:bg-list-hover',
          adaptive ? '@[600px]/block:py-2' : 'md:py-2',
          selection?.isSelected(a.id) && 'bg-list-hover',
          completion && 'activity-completing',
          reopening && 'activity-reopening',
          completion?.phase === 'leaving' && 'activity-leaving',
          !completion && returningActivities.has(a.id) && 'activity-returning',
        )}
      >
        {/* Puxa o círculo 6 px para a esquerda: o fundo do hover continua dentro do recuo da linha. */}
        <div
          className={cn(
            '-ml-1.5 flex items-center gap-1',
            adaptive ? '@max-[600px]/block:self-start' : 'max-md:self-start',
          )}
        >
          {/* Com a seleção aberta no cabeçalho, a caixa fica no lugar do círculo de concluir. */}
          {selection?.active ? (
            <span className="inline-flex size-7 items-center justify-center">
              <Checkbox
                aria-label={`Selecionar ${a.title}`}
                checked={selection.isSelected(a.id)}
                disabled={selection.busy || !!completion}
                onCheckedChange={(checked) => selection.toggle([a.id], checked === true)}
              />
            </span>
          ) : isRecord ? (
            <span className="inline-flex size-7 items-center justify-center text-muted-foreground">
              <Icon name="file-alt" size="md" aria-hidden />
            </span>
          ) : (
            <ActivityCompletionButton
              label={completionLabel}
              status={displayStatus}
              transitioning={!!completion}
              disabled={!perm.canComplete || act.isPending}
              onClick={(event) => {
                void transitionActivity(
                  a,
                  event.currentTarget.closest('li')?.getBoundingClientRect().height ?? 56,
                );
              }}
            />
          )}
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <div className="min-w-0">
            <div className="flex min-w-0 items-baseline gap-1">
              <a
                href={`?${params}`}
                data-slot="link"
                className={cn(
                  'activity-title block min-w-0 text-sm [overflow-wrap:anywhere] no-underline',
                  adaptive
                    ? '@[600px]/block:overflow-hidden @[600px]/block:text-ellipsis @[600px]/block:whitespace-nowrap'
                    : 'md:overflow-hidden md:text-ellipsis md:whitespace-nowrap',
                )}
                onClick={(e) => {
                  e.preventDefault();
                  onOpen(a.id);
                }}
              >
                <span className={cn('activity-title-text', isClosed && !reopening && 'line-through')}>
                  {a.title}
                </span>
              </a>
              {isCanceled && !reopening && (
                <Badge tone="danger" solid className="self-center">
                  Cancelada
                </Badge>
              )}
              {isDone && !reopening && (
                <Badge tone="success" solid className="self-center">
                  Concluída
                </Badge>
              )}
            </div>
            {isRecord && (
              <div className="text-sm text-muted-foreground">
                Registrado por {name(a.createdById)} em {dateTime(a.createdAt).replace(', ', ' às ')}
              </div>
            )}
            {/* Partes (o título do processo); abaixo, em 12 px, o número do processo (sem link) e o juízo. */}
            {a.matter && (
              <div className="flex min-w-0 items-center gap-2 text-sm text-secondary-foreground">
                <span className="overflow-hidden text-ellipsis whitespace-nowrap">{a.matter.title}</span>
              </div>
            )}
            {(a.matter?.cnjNumber || a.matter?.courtDivision) && (
              <div className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                <span className="overflow-hidden text-ellipsis whitespace-nowrap">
                  {[a.matter.cnjNumber ? formatCnj(a.matter.cnjNumber) : null, a.matter.courtDivision]
                    .filter(Boolean)
                    .join(' - ')}
                </span>
              </div>
            )}
          </div>
        </div>
        <span className={cn(meta, late && 'font-normal text-destructive')}>
          <WhenCell label={whenLabel(a)} />
        </span>
        <div
          className={cn(
            'flex min-w-0 flex-wrap items-center justify-end gap-1',
            adaptive
              ? '@max-[600px]/block:col-start-2 @max-[600px]/block:justify-between'
              : 'max-md:col-start-2 max-md:justify-start',
          )}
        >
          {perm.canEdit && (
            <div className={rowActionsClass}>
              {!isRecord && (
                <>
                  <ResponsibleEditor
                    compact
                    icon
                    id={a.responsibleId}
                    teamId={a.responsibleTeamId}
                    meId={me.user.id}
                    label={responsibleName(a, name)}
                    onChange={(patch) => act.mutate(() => api.patch(`/activities/${a.id}/quick`, patch))}
                  />
                  <ScheduleButton
                    compact
                    activity={a}
                    onPick={(day, startTime) => act.mutate(() => rescheduleActivity(a.id, day, startTime))}
                  />
                </>
              )}
              <RowActionButton
                label="Editar"
                aria-label={`Editar ${a.title}`}
                variant="ghost"
                onClick={() => quickAdd(a.type, { editId: a.id })}
                size="icon-sm"
              >
                <Icon name="edit" />
              </RowActionButton>
            </div>
          )}
          {/* Envolvido e responsável no grupo sobreposto do design system; com uma pessoa só, o mesmo grupo (mesmo visual). */}
          {/* Nas listas de atividades, avatares de 32 px num cinza mais claro que o das outras listas. */}
          <AvatarStack className="**:data-[slot=avatar]:size-8 **:data-[slot=avatar-fallback]:bg-[color-mix(in_srgb,var(--foreground)_10%,var(--background))] **:data-[slot=avatar-fallback]:text-secondary-foreground">
            {participants.slice(0, 1).map((id) => (
              <Avatar key={id} name={name(id)} me={id === me.user.id} />
            ))}
            <ResponsibleAvatar activity={a} name={name} meId={me.user.id} />
          </AvatarStack>
        </div>
        <ActivityResult activity={a} className="col-start-2 -col-end-1" />
      </li>
    );
  };

  // Quadro das listas (`.list-frame`), com as linhas no recuo da tabela.
  return (
    <ul className={cn('list-frame m-0 list-none p-0', embedded && 'list-frame--embedded')}>
      {header && (
        <li
          aria-hidden={!selection || undefined}
          className={cn(grid, 'activity-list-head', !selection && headHidden)}
        >
          {selection ? (
            <span className="-ml-1.5 inline-flex size-7 items-center justify-center">
              <SelectionHeaderCheckbox items={items} />
            </span>
          ) : (
            <span className="w-5" />
          )}
          <span>Atividade</span>
          <span className={headHidden}>Data</span>
          <span className={cn('text-right', headHidden)}>Responsáveis</span>
        </li>
      )}
      {items.map(row)}
    </ul>
  );
}
