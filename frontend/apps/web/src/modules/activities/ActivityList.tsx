import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { PRIORITY_LEVELS, type PriorityLevel } from '@orvya/shared';
import { Avatar, Dropdown, Icon, IconButton, useConfirm, useToast } from '@orvya/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { useQuickAdd } from '@/app/quickAdd';
import { api, errorMessage } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { useMembers } from '@/lib/lookups';
import { ResponsibleEditor, ScheduleButton } from './ActivityOverlay';
import { activityPermissions } from './ActivityBulk';
import { completeActivity, useCompletionPrompt } from './ActivityCompletion';
import { TYPE_NOUN, activityDay, invalidateActivities, reopenConfirm, responsibleName, whenLabel, type Activity } from './api';
import { PriorityFlag, priorityOf, priorityText } from './PriorityFlag';
import { ResponsibleAvatar } from './ResponsibleAvatar';
import { ActivityResult } from './ActivityResult';
import { cn } from '@orvya/ui/lib/utils';

/** Concluir e prioridade usam uma área de 28 px. */
const control = 'size-7 rounded-full p-0';
/** Concluir usa fundo cinza padrão, com borda e ícone verdes no hover/foco. */
const completionHover = 'border-neutral-600 dark:border-neutral-400 hover:bg-action-hover hover:border-green-600 focus-visible:bg-action-hover focus-visible:border-green-600 dark:hover:bg-action-hover dark:focus-visible:bg-action-hover';
/** Reabrir: borda e ícone cinza médio; hover/foco em azul primário sobre o fundo padrão. */
const reopenHover = 'border-neutral-500 text-neutral-500 hover:bg-action-hover hover:border-primary-action focus-visible:bg-action-hover focus-visible:border-primary-action dark:hover:bg-action-hover dark:focus-visible:bg-action-hover';
const textSmBold = 'text-sm font-normal text-muted-foreground max-md:col-start-2';
/** Esconde os participantes quando as ações aparecem por cima (ou ao lado, em telas pequenas e de toque). */
const avatarsUnderActions = 'transition-opacity duration-200 group-hover/row:pointer-events-none group-hover/row:opacity-0 group-focus-within/row:pointer-events-none group-focus-within/row:opacity-0 max-md:hidden pointer-coarse:hidden [@media(hover:none)]:hidden';
type Completion = { phase: 'checking' | 'leaving' | 'hidden'; height: number; version: number; direction: 'complete' | 'reopen' };
const returningActivities = new Set<string>();
const pause = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

/** Linhas compartilhadas pela Área de trabalho, pela Agenda em lista e pelas atividades dos processos. */
/** `plain` (Área de trabalho): data em peso regular, sem caixa alta. */
export function ActivityList({ items, onOpen, plain, borderless }: { items: Activity[]; onOpen: (id: string) => void; plain?: boolean; borderless?: boolean }) {
  const meta = plain ? 'text-sm font-normal text-muted-foreground max-md:col-start-2' : textSmBold;
  const me = useMe();
  const location = useLocation();
  const perms = usePerms();
  const quickAdd = useQuickAdd();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const askCompletion = useCompletionPrompt();
  const { name } = useMembers();
  const [completions, setCompletions] = useState<Record<string, Completion>>({});
  const [priorityPulses, setPriorityPulses] = useState<Record<string, { sequence: number }>>({});
  const mounted = useRef(true);
  const inFlight = useRef(new Set<string>());
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const refresh = () => invalidateActivities(qc);
  const act = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onMutate: () => toast.loading('Atualizando atividade…'), onSuccess: (message, _v, id) => { toast.success(typeof message === 'string' ? message : 'Atividade atualizada.', { id }); refresh(); }, onError: (e, _v, id) => toast.error(errorMessage(e), { id }) });
  const transitionActivity = async (activity: Activity, height: number) => {
    if (inFlight.current.has(activity.id)) return;
    inFlight.current.add(activity.id);
    const direction = activity.status === 'OPEN' ? 'complete' : 'reopen';
    const input = direction === 'complete' ? await askCompletion(activity, input => completeActivity(activity.id, input)) : null;
    if (direction === 'complete' ? !input : !(await confirm(reopenConfirm(activity)))) { inFlight.current.delete(activity.id); return; }
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const snapshot: Completion = { phase: 'checking', height, version: activity.version, direction };
    setCompletions((current) => ({ ...current, [activity.id]: snapshot }));
    const toastId = toast.loading(direction === 'reopen' ? 'Reabrindo atividade…' : 'Concluindo atividade…');
    try {
      await Promise.all([input ? Promise.resolve() : api.post(`/activities/${activity.id}/reopen`), pause(reducedMotion ? 0 : 1200)]);
      if (mounted.current) setCompletions((current) => ({ ...current, [activity.id]: { ...snapshot, phase: 'leaving' } }));
      await pause(reducedMotion ? 0 : 450);
      if (mounted.current) setCompletions((current) => ({ ...current, [activity.id]: { ...snapshot, phase: 'hidden' } }));
      if (direction === 'reopen') { returningActivities.add(activity.id); setTimeout(() => returningActivities.delete(activity.id), 3000); }
      refresh();
      toast.success(direction === 'reopen' ? 'Atividade reaberta.' : 'Atividade concluída.', { id: toastId });
    } catch (error) {
      if (mounted.current) setCompletions((current) => { const next = { ...current }; delete next[activity.id]; return next; });
      toast.error(errorMessage(error), { id: toastId });
    } finally {
      inFlight.current.delete(activity.id);
    }
  };
  const changePriority = (activity: Activity, priority: PriorityLevel) => {
    if (priorityOf(activity.priority) === priority) return;
    setPriorityPulses((current) => ({ ...current, [activity.id]: { sequence: (current[activity.id]?.sequence ?? 0) + 1 } }));
    act.mutate(() => api.patch(`/activities/${activity.id}/quick`, { priority }));
  };
  const row = (a: Activity) => {
    const savedCompletion = completions[a.id];
    const completion = savedCompletion && !(savedCompletion.phase === 'hidden' && a.status === 'OPEN' && a.version > savedCompletion.version) ? savedCompletion : undefined;
    if (completion?.phase === 'hidden') return null;
    const reopening = completion?.direction === 'reopen';
    const checked = !reopening && (a.status !== 'OPEN' || !!completion);
    const showReopen = a.status !== 'OPEN' && !reopening;
    const allowed = activityPermissions(a, perms);
    const perm = { canEdit: allowed.canEdit && !completion, canComplete: allowed.canComplete && !completion };
    const isDone = a.status === 'DONE';
    const isCanceled = a.status === 'CANCELED';
    const isClosed = a.status !== 'OPEN';
    const late = a.overdue && !isClosed;
    const completionLabel = isClosed ? (a.type === 'TASK' && isDone ? 'Marcar como não concluída' : `Reabrir ${TYPE_NOUN[a.type].noun}`) : `Concluir ${TYPE_NOUN[a.type].noun}`;
    const participants = [...new Set(a.participantIds)].filter((id) => id !== a.responsibleId);
    const params = new URLSearchParams(location.search);
    params.set('activity', a.id);
    // Registro: sem concluir nem prioridade; mostra quem inseriu e quando.
    const isRecord = a.type === 'RECORD';
    return (
      <li key={a.id} data-completion={completion?.phase} aria-busy={!!completion || undefined} style={completion ? { '--completion-row-height': `${completion.height}px` } as CSSProperties : undefined} className={cn('group/row grid min-h-[var(--size-table-row-h)] grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1 border-b border-border px-2 py-3 focus-within:bg-list-hover hover:bg-list-hover md:grid-cols-[auto_minmax(0,1fr)_100px_140px] md:gap-2 md:py-2 min-[1101px]:grid-cols-[auto_minmax(0,1fr)_130px_160px]', completion && 'activity-completing', reopening && 'activity-reopening', completion?.phase === 'leaving' && 'activity-leaving', borderless && 'border-b-0', !completion && returningActivities.has(a.id) && 'activity-returning')}>
        <div className="flex items-center gap-0.5 max-md:self-start">
          {isRecord ? (
            <>
              <span className={cn(control, 'inline-flex items-center justify-center text-muted-foreground')}><Icon name="description" size={20} className="size-5" aria-hidden /></span>
              <span aria-hidden className={cn(control, 'invisible inline-flex items-center justify-center')}><PriorityFlag value={0} className="size-5" /></span>
            </>
          ) : (<>
          <IconButton label={completionLabel} data-completion-action={showReopen ? 'reopen' : 'complete'} variant="ghost" size="icon-sm" className={cn(control, 'size-5', showReopen ? reopenHover : completionHover, 'completion-action cursor-pointer', completion && 'disabled:opacity-100')} aria-pressed={checked} disabled={!perm.canComplete || act.isPending} onClick={(event) => { void transitionActivity(a, event.currentTarget.closest('li')?.getBoundingClientRect().height ?? 56); }}>
            {showReopen
              ? <Icon name="restart_alt" size={14} className="size-3.5! self-center text-neutral-500" data-activity-completion="" />
              : <Icon name="done_outline" size={14} className={cn('size-3.5! self-center', !completion && 'opacity-0 group-hover/button:opacity-100 group-focus-visible/button:opacity-100')} data-activity-completion="" />}
          </IconButton>
          <Dropdown
            items={PRIORITY_LEVELS.map((level) => ({
              label: priorityText(level),
              icon: <PriorityFlag value={level} size={16} />,
              onClick: () => changePriority(a, level),
            }))}
            trigger={(tp) => (
              <IconButton label={`${priorityText(a.priority)}. Alterar prioridade`} title="Alterar prioridade" variant="ghost" size="icon-sm" className={control} disabled={!perm.canEdit || act.isPending} {...tp}>
                <PriorityFlag key={`priority-${priorityPulses[a.id]?.sequence ?? 0}`} value={a.priority} className={cn('size-5', priorityPulses[a.id] && 'activity-priority-pulse')} />
              </IconButton>
            )}
          />
          </>)}
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <div className="min-w-0">
            <div className="flex min-w-0 items-baseline gap-1">
            <a href={`?${params}`} data-slot="link" className={cn('block min-w-0 text-sm font-semibold [overflow-wrap:anywhere] text-foreground no-underline hover:text-foreground hover:no-underline md:overflow-hidden md:text-ellipsis md:whitespace-nowrap', late && 'text-destructive hover:text-destructive', isClosed && !reopening && 'text-muted-foreground line-through hover:line-through hover:text-muted-foreground')} onClick={(e) => { e.preventDefault(); onOpen(a.id); }}><span className="activity-title-text">{a.title}</span></a>
              {isCanceled && !reopening && <span className="shrink-0 text-xs font-normal text-destructive">Cancelada</span>}
              {isDone && !reopening && <span className="shrink-0 text-xs font-normal text-green-700 dark:text-green-400">Concluída</span>}
            </div>
            {isRecord && <div className="text-sm text-muted-foreground">Registrado por {name(a.createdById)} em {dateTime(a.createdAt).replace(', ', ' às ')}</div>}
            {a.matter && <div className={cn('flex min-w-0 items-center gap-2 text-sm text-muted-foreground', late && 'text-destructive')}>
              <span className="overflow-hidden text-ellipsis whitespace-nowrap">{a.matter.title}</span>
            </div>}
          </div>
        </div>
        <span className={cn(meta, late && 'font-normal text-destructive')}>{whenLabel(a) || 'Sem data'}</span>
        <div className="relative flex min-w-0 items-center justify-end self-stretch max-md:col-start-2 max-md:min-h-[var(--control-h-sm)] max-md:justify-start">
          <div className={cn('flex items-center pr-1 [&>:not(:first-child)]:-ml-2', perm.canEdit && avatarsUnderActions)}><ResponsibleAvatar activity={a} name={name} meId={me.user.id} />{participants.slice(0, 1).map(id => <Avatar key={id} name={name(id)} me={id === me.user.id} />)}</div>
          <div className="list-actions pointer-events-none absolute inset-0 flex translate-x-2 items-center justify-end gap-0 opacity-0 [--list-action-compact:var(--space-2)] group-focus-within/row:pointer-events-auto group-focus-within/row:translate-x-0 group-focus-within/row:opacity-100 group-hover/row:pointer-events-auto group-hover/row:translate-x-0 group-hover/row:opacity-100 max-md:pointer-events-auto max-md:static max-md:flex-wrap max-md:justify-start max-md:translate-x-0 max-md:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:translate-x-0 pointer-coarse:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:translate-x-0 [@media(hover:none)]:opacity-100 [&[hidden]]:hidden" hidden={!perm.canEdit}>
            {perm.canEdit && (
              <>
                {!isRecord && <>
                <ResponsibleEditor compact icon id={a.responsibleId} teamId={a.responsibleTeamId} meId={me.user.id} label={responsibleName(a, name)} onChange={(patch) => act.mutate(() => api.patch(`/activities/${a.id}/quick`, patch))} />
                <ScheduleButton compact value={activityDay(a)} onPick={(date) => act.mutate(() => api.post(`/activities/${a.id}/reschedule`, { preset: 'DATE', date }))} />
                </>}
                <IconButton label="Editar" aria-label={`Editar ${a.title}`} variant="ghost" onClick={() => quickAdd(a.type, { editId: a.id })} size="icon-sm">
                  <Icon name="edit" size={16} />
                </IconButton>
              </>
            )}
          </div>
        </div>
        <ActivityResult activity={a} className="col-start-2 -col-end-1" />
      </li>
    );
  };

  return <ul className={cn('m-0 list-none border-border p-0', !borderless && 'border-t')}>{items.map(row)}</ul>;
}
