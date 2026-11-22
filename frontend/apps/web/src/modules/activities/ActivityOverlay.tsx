import { Card as SurfaceCard } from '@orvya/ui/shadcn/card';
import { ProgressBar } from '@orvya/ui';
import { Tooltip } from '@orvya/ui';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { draftRegistry } from '@orvya/ui';
import { TabPanel } from '@orvya/ui';
import { crmText } from '@/lib/crm';
import { ErrorCard } from '@/components/ErrorCard';
import { useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ACTIVITY_STATUS_LABEL, ACTIVITY_TYPE_LABEL, MODALITY_LABEL, PRIORITY_LABEL, PRIORITY_LEVELS, RECURRENCE_LABEL } from '@orvya/shared';
import { PriorityFlag } from './PriorityFlag';
import {
  actionHover,
  Icon,
  Avatar, avatarInitials,
  Badge,
  Button,
  Checkbox,
  DateTimeCalendar,
  Dropdown,
  EmptyState,
  Field,
  IconButton,
  MiniCalendar,
  Modal,
  Popover,
  RichTextView,
  Select,
  Spinner,
  Tabs,
  TextInput,
  addDaysIso,
  nextWeekdayIso,
  useConfirm,
  useToast,
} from '@orvya/ui';
import { useQuickAdd } from '@/app/quickAdd';
import { api, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { dateTime, relative, todayIso } from '@/lib/format';
import { useMembers, useTeams } from '@/lib/lookups';
import { useLiveEvents } from '@/modules/alerts/live';
import { TYPE_COLOR, TYPE_NOUN, activitySchedule, invalidateActivities, reopenConfirm, rescheduleActivity, responsibleName, whenLabel, type Activity, type ActivityDetail, type Checklist, type CommentRow } from './api';
import { Badge as ShadBadge } from '@orvya/ui/shadcn/badge';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { cn } from '@orvya/ui/lib/utils';
import { inlineClass } from './classes';
import { ActivityAttachments } from './ActivityAttachments';
import { completeActivity, useCancellationPrompt, useCompletionPrompt, type CompletionInput } from './ActivityCompletion';
import { ActivityDescriptionEditor } from './ActivityDescriptionEditor';
import { ActivityResult } from './ActivityResult';
import { ActivityCompletionButton } from './ActivityCompletionButton';
import { CommentInput } from './CommentInput';
import { CommentText } from './CommentText';
import { ActivityReminderButton } from './ActivityReminderButton';

type Tab = 'documents' | 'activities' | 'checklists' | 'comments' | 'history';

/** Host global: abre a página flutuante quando a URL contém `?activity=<id>` (doc 02 §5). */
export default function ActivityOverlayHost() {
  const loc = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  // SSE global: atualiza contadores de alertas em tempo real e avisa sobre novos alertas. Os andamentos recebidos
  // (o evento traz `matterId`) ficam só no sino e na página Notificações, sem aviso na tela.
  useLiveEvents((type, data) => {
    if (type === 'alert.created' && data?.title && !data.matterId && !window.location.pathname.startsWith('/app/alerts'))
      toast.info(String(data.title), data.link ? { label: 'Ver', onClick: () => navigate(String(data.link)) } : undefined);
  });
  const id = new URLSearchParams(loc.search).get('activity');
  const close = () => {
    const p = new URLSearchParams(loc.search);
    p.delete('activity');
    const q = p.toString();
    navigate({ pathname: loc.pathname, search: q ? `?${q}` : '' }, { replace: true });
  };
  if (!id) return null;
  return <ActivityPage key={id} id={id} onClose={close} />;
}

function ActivityPage({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const requestClose = async () => { if (await draftRegistry.requestExit(confirm)) onClose(); };
  const guardedTab = async (next: Tab) => { if (await draftRegistry.requestExit(confirm)) setTab(next); };
  const quickAdd = useQuickAdd();
  const me = useMe();
  const navigate = useNavigate();
  const loc = useLocation();
  const { name } = useMembers();
  const [tab, setTab] = useState<Tab>('documents');
  const [newChecklist, setNewChecklist] = useState(false);
  const [workflowOpen, setWorkflowOpen] = useState(false);
  const q = useQuery({ queryKey: ['activity', id], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<ActivityDetail>(`/activities/${id}`, undefined, { signal }), retry: false });
  const a = q.data;

  const refresh = () => invalidateActivities(qc);
  const askCompletion = useCompletionPrompt();
  const askCancellation = useCancellationPrompt();
  const cancelCurrent = async (activity: ActivityDetail) => { if (await askCancellation(activity)) onClose(); };
  // Um aviso por ação: "processando" → resultado (mensagens próprias para concluir, reabrir e cancelar).
  const run = useMutation({
    mutationFn: ({ fn }: { fn: () => Promise<unknown>; loading?: string; done?: string }) => fn(),
    onMutate: ({ loading }) => toast.loading(loading ?? 'Atualizando atividade…'),
    onSuccess: (_r, { done }, toastId) => { toast.success(done ?? 'Atividade atualizada.', { id: toastId }); refresh(); },
    onError: (e, _v, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });
  const quick = (body: Record<string, unknown>) => run.mutate({ fn: () => api.patch(`/activities/${id}/quick`, body) });
  const reschedule = (day: string, startTime?: string) => run.mutate({ fn: () => rescheduleActivity(id, day, startTime), loading: 'Reagendando atividade…' });
  const reopen = (activityId: string) => run.mutate({ fn: () => api.post(`/activities/${activityId}/reopen`), loading: 'Reabrindo atividade…', done: 'Atividade reaberta.' });
  const complete = (activityId: string, input: CompletionInput, onSuccess?: () => void) =>
    run.mutateAsync({ fn: () => completeActivity(activityId, input), loading: 'Concluindo atividade…', done: 'Atividade concluída.' }, { onSuccess });

  const openActivity = (childId: string) => {
    const p = new URLSearchParams(loc.search);
    p.set('activity', childId);
    navigate({ pathname: loc.pathname, search: `?${p}` });
  };

  const remove = async () => {
    if (!a) return;
    const recurring = !!(a.recurrenceParentId || a.recurrenceRule);
    const ok = await confirm({
      title: 'Deseja excluir esta atividade?',
      message: recurring ? 'Somente esta ocorrência será excluída. A atividade ficará na lixeira por 30 dias.' : 'A atividade ficará na lixeira por 30 dias e poderá ser restaurada.',
      confirmLabel: 'Excluir mesmo assim',
      danger: true,
    });
    if (!ok) return;
    const toastId = toast.loading(a.type === 'TASK' ? 'Excluindo tarefa…' : 'Excluindo atividade…');
    try {
      await api.del(`/activities/${a.id}`);
      toast.success(a.type === 'TASK' ? 'A tarefa foi excluída.' : 'A atividade foi excluída.', { id: toastId });
      refresh();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e), { id: toastId });
    }
  };

  const content = () => {
    if (q.isLoading) return <Spinner />;
    if (q.isError) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
    if (!a)
      return <EmptyState illustration="not-found" title="Atividade não encontrada" description="Ela pode ter sido excluída ou você não tem acesso a ela." />;
    const p = a.permissions;
    const dateLabel = whenLabel(a) || 'Sem data';
    const dateBadge = <MetaBadge variant={a.overdue ? 'destructive' : 'secondary'}><Icon name="calendar_month" />{dateLabel}</MetaBadge>;
    // Registro: só o texto, a data informada, o responsável e quem inseriu e quando.
    if (a.type === 'RECORD')
      return (
        <>
          <div className="flex max-w-full min-w-0 flex-col gap-3 border-b border-border px-4 py-5 md:px-5">
            <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
              <Meta label="Data">{dateBadge}</Meta>
              <Meta label="Responsável"><MetaBadge>{responsibleName(a, name)}</MetaBadge></Meta>
              <Meta label="Registrado por">{name(a.createdById)}</Meta>
              <Meta label="Registrado em">{dateTime(a.createdAt).replace(', ', ' às ')}</Meta>

            </div>
          </div>
          <div className="max-w-full min-w-0 px-4 py-5 md:px-5">
            <RichTextView html={a.description} />
          </div>
        </>
      );
    return (
      <>
        <div className="flex max-w-full min-w-0 flex-col gap-3 border-b border-border px-4 py-5 md:px-5">
          <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            <Meta label="Data">
              {p.canEdit ? <ScheduleButton label={dateLabel} activity={a} onPick={reschedule} /> : dateBadge}
            </Meta>
            <Meta label="Responsável">
              <ResponsibleEditor id={a.responsibleId} teamId={a.responsibleTeamId} meId={me.user.id} label={responsibleName(a, name)} disabled={!p.canEdit} onChange={quick} />
            </Meta>
            <Meta label="Status">
              <Badge tone={a.overdue ? 'danger' : a.status === 'DONE' ? 'success' : 'neutral'}>
                {a.overdue ? 'Atrasada' : ACTIVITY_STATUS_LABEL[a.status]}
              </Badge>
            </Meta>
            <Meta label="Prioridade">
              <PriorityEditor value={a.priority} disabled={!p.canEdit} onChange={(priority) => quick({ priority })} />
            </Meta>
            <Meta label="Quadro CRM">{a.kanbanColumn ? `${crmText(a.kanbanColumn.board.name)} › ${a.kanbanColumn.name}` : 'Nenhum'}</Meta>
            <Meta label="Criado por">{name(a.createdById)}</Meta>
            {a.participantIds.length > 0 && <Meta label="Envolvidos">{a.participantIds.map((u) => name(u)).join(', ')}</Meta>}
            {(a.location || a.modality) && <Meta label="Local">{[a.location, a.modality ? MODALITY_LABEL[a.modality as keyof typeof MODALITY_LABEL] : null].filter(Boolean).join(' · ')}</Meta>}
            {(a.courthouse || a.courtRoom) && <Meta label="Fórum">{[a.courthouse, a.courtRoom].filter(Boolean).join(' — ')}</Meta>}
            {a.meetingUrl && <Meta label="Sala virtual"><a href={a.meetingUrl} target="_blank" rel="noopener noreferrer" className="inline-link [overflow-wrap:anywhere]">Acessar sala virtual</a></Meta>}
            {a.alertAmount && <Meta label="Alerta">{`${a.alertAmount} ${a.alertUnit === 'HOURS' ? 'hora(s)' : 'dia(s)'} antes`}</Meta>}

          </div>
        </div>
        <div className="flex max-w-full min-w-0 flex-1 flex-col gap-4 px-4 py-5 md:px-5 [&>*]:max-w-full [&>*]:min-w-0">
          <ActivityDescriptionEditor key={a.id} activity={a} canEdit={p.canEdit} />
          <ActivityResult activity={a} block />
          <Tabs<Tab> idPrefix="tabs-activityoverlay-1"
            ariaLabel="Seções da atividade"
            value={tab}
            onChange={guardedTab}
            items={[
              { key: 'documents', label: `Documentos${a.attachments?.length ? ` (${a.attachments.length})` : ''}` },
              { key: 'activities', label: `Atividades${a.children.length ? ` (${a.children.length})` : ''}` },
              { key: 'checklists', label: `Checklists${a.checklists.length ? ` (${a.checklists.length})` : ''}` },
              { key: 'comments', label: `Comentários${a.commentCount ? ` (${a.commentCount})` : ''}` },
              { key: 'history', label: 'Histórico de alterações' },
            ]}
          /><TabPanel idPrefix="tabs-activityoverlay-1" value={tab}>
          {tab === 'activities' && (
            <SubActivities
              a={a}
              onOpen={openActivity}
              onAddTask={() => quickAdd('TASK', { parentActivityId: a.id, matterId: a.matter?.id, matterLabel: a.matter?.title, consultationId: a.consultation?.id, consultationLabel: a.consultation?.subject })}
              onAddChecklist={() => {
                setTab('checklists');
                setNewChecklist(true);
              }}
              onAddWorkflow={() => setWorkflowOpen(true)}
              onToggle={async (childId, isDone) => {
                const child = a.children.find((c) => c.id === childId);
                if (isDone) { if (child && await confirm(reopenConfirm(child))) reopen(childId); return; }
                if (child) await askCompletion(child, input => complete(childId, input));
              }}
            />
          )}
          {tab === 'documents' && <ActivityAttachments activityId={a.id} attachments={a.attachments ?? []} canEdit={p.canEdit} onUpdated={refresh} />}
          {tab === 'checklists' && <Checklists a={a} creating={newChecklist} setCreating={setNewChecklist} />}
          {tab === 'comments' && <Comments activityId={a.id} />}
          {tab === 'history' && <History activityId={a.id} />}
        </TabPanel></div>
      </>
    );
  };

  // Ações no rodapé (padrão shadcn): Excluir à esquerda, secundárias em contorno e Concluir/Reabrir como principal.
  const footer = () => {
    if (q.isLoading || q.isError) return undefined;
    if (!a)
      return (
        <Button variant="outline" onClick={requestClose}>
          Fechar
        </Button>
      );
    const p = a.permissions;
    if (a.type === 'RECORD')
      return (
        <div role="toolbar" aria-label="Ações do registro" className="grid w-full grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end [&>:last-child:nth-child(odd)]:col-span-2">
          <Button variant="outline" className="sm:mr-auto" icon={<Icon name="delete" />} disabled={!p.canDelete} onClick={remove}>Excluir</Button>
          <Button variant="default" icon={<Icon name="edit" />} disabled={!p.canEdit} onClick={() => quickAdd('RECORD', { editId: a.id })}>Editar</Button>
        </div>
      );
    // Concluída ou cancelada: a ação é reabrir (a API devolve as duas para OPEN), como na lista de atividades.
    const done = a.status !== 'OPEN';
    const toggleDone = async () => {
      if (done) { if (await confirm(reopenConfirm(a))) reopen(a.id); return; }
      const input = await askCompletion(a, input => complete(a.id, input), onClose);
      if (input) onClose();
    };
    return (
      <div role="toolbar" aria-label="Ações da atividade" className="grid w-full grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end [&>:last-child:nth-child(odd)]:col-span-2">
        <Button variant="outline" className="sm:mr-auto" icon={<Icon name="delete" />} disabled={!p.canDelete} onClick={remove}>Excluir</Button>
        <Button variant="outline" icon={<Icon name="edit" />} disabled={!p.canEdit} onClick={() => quickAdd(a.type, { editId: a.id })}>Editar</Button>
        {a.status !== 'CANCELED' && <Button variant="outline" icon={<Icon name="close" />} disabled={!p.canComplete || run.isPending} onClick={() => void cancelCurrent(a)}>{`Cancelar ${TYPE_NOUN[a.type].noun}`}</Button>}
        <Button variant="default" icon={<Icon name={done ? 'undo' : 'check'} />} disabled={!p.canComplete || run.isPending} onClick={() => void toggleDone()}>
          {done ? 'Reabrir' : 'Concluir'}
        </Button>
      </div>
    );
  };

  const headerActions = a && a.type !== 'RECORD' ? <ActivityReminderButton activity={a} /> : undefined;
  const headerExtra = a && (a.recurrenceRule || a.breadcrumbs.length > 0) ? <div className="flex min-w-0 flex-col gap-1 text-sm text-muted-foreground">
    {a.recurrenceRule && <span className="flex items-center gap-2"><Icon name="repeat" size="xs" aria-label={RECURRENCE_LABEL[a.recurrenceRule as keyof typeof RECURRENCE_LABEL]} /></span>}
          {a.breadcrumbs.length > 0 && (
            <nav className="flex flex-wrap gap-x-2 gap-y-1 text-sm text-muted-foreground" aria-label="Vínculos">
              {a.breadcrumbs.map((b) => (
                <span key={b.id}>
                  {b.type === 'LAWSUIT' || b.type === 'CASE' ? (
                    <Link to={`/app/matters/${b.id}`} className="text-primary-text no-underline hover:text-primary-text hover:underline">{b.title}</Link>
                  ) : b.type === 'CONSULTATION' ? (
                    <Link to={`/app/consultations/${b.id}`} className="text-primary-text no-underline hover:text-primary-text hover:underline">{b.title}</Link>
                  ) : (
                    <a data-slot="link" className="text-sm font-normal text-foreground no-underline hover:text-foreground hover:no-underline" href={`?activity=${b.id}`} onClick={(e) => { e.preventDefault(); openActivity(b.id); }}>{ACTIVITY_TYPE_LABEL[b.type as keyof typeof ACTIVITY_TYPE_LABEL] ?? 'Atividade'}: {b.title}</a>
                  )}
                </span>
              ))}
            </nav>
          )}
  </div> : undefined;

  const accent = a ? TYPE_COLOR[a.type] : 'var(--primary)';
  return (
    <>
      <Modal dividers={false} open onClose={requestClose} title={a ? <span className={cn(a.status === 'DONE' && 'text-muted-foreground line-through')}>{a.title}</span> : 'Atividade'} headerExtra={headerExtra} headerActions={headerActions} ariaLabel={a ? `${ACTIVITY_TYPE_LABEL[a.type]}: ${a.title}` : 'Atividade'} accent={accent} unpadded footer={footer()}>
        {content()}
      </Modal>
      {workflowOpen && a && <ApplyWorkflowModal activityId={a.id} onClose={() => setWorkflowOpen(false)} onDone={refresh} />}
    </>
  );
}

function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-sm font-normal text-muted-foreground">{label}</span>
      <span className="flex min-w-0 flex-wrap items-center gap-2 text-sm [overflow-wrap:anywhere] text-foreground [&_[data-slot=badge]]:text-[11px] [&_button]:max-w-full [&_button]:whitespace-normal">{children}</span>
    </div>
  );
}

/** A área de toque das badges editáveis se estende acima e abaixo do contorno. */
function MetaBadge({ asChild, className, ...props }: ComponentProps<typeof ShadBadge>) {
  return <ShadBadge variant="secondary" {...props} asChild={asChild} data-slot="badge" className={cn(
    'max-w-full text-start whitespace-normal',
    asChild && 'relative after:absolute after:inset-x-0 after:-inset-y-2 disabled:pointer-events-none disabled:opacity-50',
    className,
  )} />;
}

export function ScheduleButton({ activity, onPick, compact, label }: {
  activity: Pick<Activity, 'type' | 'allDay' | 'dueDate' | 'startAt'>;
  onPick: (day: string, startTime?: string) => void;
  compact?: boolean;
  label?: ReactNode;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const apply = (day: string, startTime?: string) => {
    setOpen(false);
    ref.current?.focus({ preventScroll: true });
    onPick(day, startTime);
  };
  let calendar: ReactNode;
  if (open) {
    const { day, startTime } = activitySchedule(activity);
    const today = todayIso();
    const shortcuts = [
      { label: 'Amanhã', iso: addDaysIso(today, 1) },
      { label: 'Próxima segunda', iso: nextWeekdayIso(1, today) },
    ];
    calendar = startTime === undefined ? (
      <MiniCalendar value={day} shortcuts={shortcuts} onSelect={apply} />
    ) : (
      <DateTimeCalendar value={day} shortcuts={shortcuts}
        timeFields={[{ label: 'Hora de início', value: startTime, required: true }]}
        onApply={(date, [time]) => apply(date, time)} />
    );
  }
  return (
    <>
      {compact ? (
        <IconButton ref={ref} label="Reagendar" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)} size="icon-sm">
          <Icon name="calendar_month" />
        </IconButton>
      ) : (
        <MetaBadge asChild>
          <button ref={ref} type="button" aria-label={label ? 'Reagendar' : 'Agendar'} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <Icon name="calendar_month" />{label ?? 'Agendar'}
          </button>
        </MetaBadge>
      )}
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} align="end" role="dialog" label="Reagendar" trapFocus>
        {calendar}
      </Popover>
    </>
  );
}

/** Troca o responsável por um usuário ou por uma equipe. */
/** `icon`: botão de ação da lista (ícone em vez do avatar do responsável atual). */
export function ResponsibleEditor({ id, teamId, label, meId, onChange, disabled, compact, icon }: { id: string | null; teamId?: string | null; label: string; meId: string; onChange: (patch: { responsibleId: string } | { responsibleTeamId: string }) => void; disabled?: boolean; compact?: boolean; icon?: boolean }) {
  const members = useMembers();
  const { teams } = useTeams();
  const options = members.members.filter((member) => member.status === 'ACTIVE');
  const teamOptions = teams.filter((team) => team.memberIds.length);
  if (disabled && !compact) return <MetaBadge>{label}</MetaBadge>;
  return (
    <Dropdown trigger={(props) => compact ? (
      <Tooltip content={icon ? 'Alterar responsável' : label}><ShadButton
        {...props}
        variant="ghost"
        size={icon ? 'icon-sm' : undefined}
        className={cn('disabled:cursor-default disabled:opacity-100', icon && ['rounded-full', actionHover])}
        disabled={disabled || members.isLoading}
        aria-label={icon ? `Alterar responsável (atual: ${label})` : `Trocar responsável ${avatarInitials(label, id === meId)} (atual: ${label})`}
      >
        {icon ? <Icon name="person_edit" /> : <Avatar name={label} me={id === meId} decorative />}
      </ShadButton></Tooltip>
    ) : (
      <MetaBadge asChild>
        <button type="button" {...props} disabled={members.isLoading} aria-label={`Responsável: ${label}`}>
          {label}<Icon name="keyboard_arrow_down" />
        </button>
      </MetaBadge>
    )} items={[
      ...(teamOptions.length ? [{ group: 'Usuários' }] : []),
      ...(options.length ? options.map((member) => ({
        label: `${member.name}${member.userId === meId ? ' (eu)' : ''}${member.userId === id ? ' · atual' : ''}`,
        disabled: member.userId === id,
        onClick: () => onChange({ responsibleId: member.userId }),
      })) : [{ label: members.isError ? 'Não foi possível carregar os usuários' : 'Nenhum usuário disponível', disabled: true }]),
      ...(teamOptions.length ? [{ group: 'Equipes' }] : []),
      ...teamOptions.map((team) => ({
        label: `${team.name}${team.id === teamId ? ' · atual' : ''}`,
        icon: <Icon name="group" />,
        disabled: team.id === teamId,
        onClick: () => onChange({ responsibleTeamId: team.id }),
      })),
    ]} />
  );
}

function PriorityEditor({ value, onChange, disabled }: { value: number; onChange: (v: number) => void; disabled?: boolean }) {
  const priority = <><PriorityFlag value={value} className="size-[11px]!" />{PRIORITY_LABEL[value] ?? PRIORITY_LABEL[0]}</>;
  if (disabled) return <MetaBadge>{priority}</MetaBadge>;
  return (
    <Dropdown
      trigger={(tp) => (
        <MetaBadge asChild>
          <button type="button" {...tp}>{priority}<Icon name="keyboard_arrow_down" /></button>
        </MetaBadge>
      )}
      items={PRIORITY_LEVELS.map((v) => ({ label: PRIORITY_LABEL[v], icon: <PriorityFlag value={v} size="sm" />, onClick: () => onChange(v), disabled: v === value }))}
    />
  );
}

function SubActivities({ a, onOpen, onAddTask, onAddChecklist, onAddWorkflow, onToggle }: { a: ActivityDetail; onOpen: (id: string) => void; onAddTask: () => void; onAddChecklist: () => void; onAddWorkflow: () => void; onToggle: (id: string, done: boolean) => void }) {
  const navigate = useNavigate();
  const addMenu = (
    <Dropdown
      align="end"
      trigger={(tp) => (
        <Button variant="outline" size="sm" iconRight={<Icon name="keyboard_arrow_down" />} {...tp}>
          Adicionar tarefa
        </Button>
      )}
      items={[
        { label: 'Adicionar tarefa', icon: <Icon name="add" />, onClick: onAddTask },
        { label: 'Adicionar checklist', icon: <Icon name="checklist" />, onClick: onAddChecklist },
        { label: 'Adicionar workflows', icon: <Icon name="repeat" />, onClick: onAddWorkflow },
      ]}
    />
  );
  if (!a.children.length)
    return (
      <EmptyState compact illustration="tasks" title="Esta tarefa ainda não possui atividades" description="Você pode adicionar uma atividade avulsa ou criar um workflow." action={
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="link" onClick={() => navigate('/app/workflows')}>
            Gerenciar workflows
          </Button>
          {addMenu}
        </div>
      } />
    );
  return (
    <div className="flex flex-col">
      <div className="row" style={{ justifyContent: 'flex-end', marginBottom: 'var(--space-3)' }}>{addMenu}</div>
      {a.children.map((c) => (
        <div key={c.id} className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border py-2 last:border-b-0 hover:bg-list-hover">
          <ShadButton variant="ghost" className={cn("block min-w-0 flex-1 overflow-hidden text-left text-ellipsis", c.overdue && c.status === 'OPEN' && "text-destructive hover:text-destructive", c.status !== 'OPEN' && "line-through")} onClick={() => onOpen(c.id)}>
            {c.title}
          </ShadButton>
          <span className={cn(c.overdue && c.status === 'OPEN' ? 'font-normal text-destructive' : 'muted', 'text-sm')}>{whenLabel(c)}</span>
          <div className="ml-auto flex flex-none items-center justify-end gap-0 [--list-action-compact:var(--space-2)]">
            <ActivityCompletionButton label={`${c.status !== 'OPEN' ? 'Reabrir' : 'Concluir'} ${c.title}`} status={c.status}
              disabled={!c.permissions.canComplete} onClick={() => onToggle(c.id, c.status !== 'OPEN')} />
          </div>
          <ActivityResult activity={c} className="basis-full" />
        </div>
      ))}
    </div>
  );
}

function Checklists({ a, creating, setCreating }: { a: ActivityDetail; creating: boolean; setCreating: (v: boolean) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const can = a.permissions.canEdit || a.permissions.canComplete;
  const [title, setTitle] = useState('');
  const [creatingBusy, setCreatingBusy] = useState(false);
  const titleEditor = useEditorGuard({ title }, creatingBusy);
  const createFlight = useSingleFlight();
  const refresh = () => qc.invalidateQueries({ queryKey: ['activity', a.id] });
  const create = () => createFlight(async () => {
    if (!title.trim()) return toast.error('Revise os campos indicados');
    setCreatingBusy(true);
    const toastId = toast.loading('Adicionando checklist…');
    try {
      await api.post(`/activities/${a.id}/checklists`, { title: title.trim(), items: [] });
      titleEditor.hydrate();
      setTitle('');
      setCreating(false);
      refresh();
      toast.success('Checklist adicionado.', { id: toastId });
    } catch (e) {
      toast.error(errorMessage(e), { id: toastId });
    } finally { setCreatingBusy(false); }
  });
  return (
    <div className="stack-sm">
      {can && !creating && (
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button variant="outline" size="sm" icon={<Icon name="add" />} onClick={() => setCreating(true)}>
            Adicionar checklist
          </Button>
        </div>
      )}
      {creating && (
        <SurfaceCard className="flex max-w-full min-w-0 flex-col">
          <Field label="Título do checklist" required>
            <TextInput value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} placeholder="Ex.: Documentos do cliente" />
          </Field>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button variant="link" onClick={() => titleEditor.close(() => setCreating(false))}>Cancelar</Button>
            <Button variant="link" onClick={create}>Salvar</Button>
          </div>
        </SurfaceCard>
      )}
      {!a.checklists.length && !creating && (
        <EmptyState compact illustration="tasks" title="Nenhum checklist" description="Divida a atividade em itens e acompanhe o progresso." />
      )}
      {a.checklists.map((c) => (
        <ChecklistCard
          key={c.id}
          activityId={a.id}
          c={c}
          can={can}
          onChanged={refresh}
          onDelete={async () => {
            if (!(await confirm({ title: 'Excluir checklist?', message: `O checklist "${c.title}" e seus itens serão excluídos.`, confirmLabel: 'Excluir mesmo assim', danger: true }))) return;
            await toast.promise(api.del(`/activities/${a.id}/checklists/${c.id}`), { loading: 'Excluindo checklist…', success: 'Checklist excluído.' }).catch(() => undefined);
            refresh();
          }}
        />
      ))}
    </div>
  );
}

function ChecklistCard({ activityId, c, can, onChanged, onDelete }: { activityId: string; c: Checklist; can: boolean; onChanged: () => unknown; onDelete: () => void }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const editor = useEditorGuard({ text }, pending);
  const flight = useSingleFlight();
  const doneCount = c.items.filter((i) => i.done).length;
  const save = (items: Checklist['items']) => flight(async () => {
    setPending(true);
    try {
      await api.put(`/activities/${activityId}/checklists/${c.id}`, { title: c.title, items });
      await onChanged();
      return true;
    } catch (e) {
      toast.error(errorMessage(e));
      return false;
    } finally { setPending(false); }
  });
  return (
    <SurfaceCard className="flex max-w-full min-w-0 flex-col">
      <div className="flex items-center gap-2">
        <h4 className="m-0 min-w-0 flex-1 text-sm font-normal! [overflow-wrap:anywhere]">{c.title}</h4>
        <span className="muted text-sm">{doneCount} de {c.items.length}</span>
        {can && (
          <IconButton label="Excluir checklist" variant="ghost" onClick={onDelete} size="icon-sm">
            <Icon name="delete" />
          </IconButton>
        )}
      </div>
      <ProgressBar className="h-1.5" tone="success" label={`Progresso de ${c.title}`} value={c.items.length ? (doneCount / c.items.length) * 100 : 0} />
      {c.items.map((i) => (
        <div key={i.id} className="row">
          <Checkbox
            checked={i.done}
            disabled={!can || pending}
            // Marcar, adicionar e remover passam pela mesma trava e esperam a lista nova: o PUT da lista inteira não
            // pode partir de itens anteriores a uma marcação ainda em andamento.
            onCheckedChange={() => flight(async () => {
              setPending(true);
              try {
                await api.patch(`/activities/${activityId}/checklists/${c.id}/items/${i.id}`, { done: !i.done }).catch((e) => toast.error(errorMessage(e)));
                await onChanged();
              } finally { setPending(false); }
            })}
            label={<span className={i.done ? 'text-muted-foreground line-through' : undefined}>{i.text}</span>}
          />
          <span className="spacer" />
          {can && (
            <IconButton label="Remover item" aria-label={`Remover item ${i.text}`} variant="ghost" disabled={pending} onClick={() => save(c.items.filter((x) => x.id !== i.id))} size="icon-sm">
              <Icon name="close" />
            </IconButton>
          )}
        </div>
      ))}
      {can && (
        <div className={inlineClass}>
          <TextInput
            placeholder="Adicionar item"
            aria-label="Novo item"
            value={text}
            maxLength={500}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={async (e) => {
              if (e.key === 'Enter' && text.trim()) {
                if (await save([...c.items, { id: '', text: text.trim(), done: false }])) { editor.hydrate(); setText(''); }
              }
            }}
          />
          <Button
            size="sm"
            variant="link"
            disabled={pending}
            onClick={async () => {
              if (!text.trim()) return;
              if (await save([...c.items, { id: '', text: text.trim(), done: false }])) { editor.hydrate(); setText(''); }
            }}
          >
            Adicionar item
          </Button>
        </div>
      )}
    </SurfaceCard>
  );
}

function Comments({ activityId }: { activityId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [text, setText] = useState('');
  const [mentions, setMentions] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const editor = useEditorGuard({ text, mentions }, sending);
  const sendFlight = useSingleFlight();
  const q = useQuery({ queryKey: ['activity', activityId, 'comments'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<CommentRow[]>(`/activities/${activityId}/comments`, undefined, { signal }) });
  const send = () => sendFlight(async () => {
    if (!text.trim()) return;
    setSending(true);
    try {
      await api.post(`/activities/${activityId}/comments`, { text: text.trim(), mentions });
      editor.hydrate();
      setText('');
      setMentions([]);
      qc.invalidateQueries({ queryKey: ['activity', activityId] });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSending(false);
    }
  });
  return (
    <div className="flex max-w-full min-w-0 flex-col gap-3">
      {q.isError && <ErrorCard error={q.error} onRetry={() => q.refetch()} />}
      {q.isLoading && <Spinner />}
      {q.data?.length === 0 && (
        <EmptyState compact illustration="comments" title="Nenhum comentário" description="Interaja com as pessoas envolvidas e mencione colegas para avisá-los." />
      )}
      {q.data?.map((c) => (
        <div key={c.id} className="flex max-w-full min-w-0 items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-baseline gap-2 text-sm [overflow-wrap:anywhere] text-muted-foreground [&>*]:max-w-full [&>*]:min-w-0 [&>b]:font-normal [&>b]:text-foreground">
              <b>{c.authorName ?? 'Usuário removido'}</b>
              <Tooltip content={dateTime(c.createdAt)}><span>{relative(c.createdAt)}</span></Tooltip>
            </div>
            <div className="mt-0.5 text-sm font-normal break-words whitespace-pre-wrap"><CommentText text={c.text} mentions={c.mentions} /></div>
          </div>
        </div>
      ))}
      <div className="max-w-full min-w-0 border-t border-input pt-3">
        <CommentInput value={text} sending={sending} onSubmit={send} onChange={(value, ids) => { setText(value); setMentions(ids); }} />
      </div>
    </div>
  );
}

function History({ activityId }: { activityId: string }) {
  const q = useQuery({ queryKey: ['activity', activityId, 'history'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<CommentRow[]>(`/activities/${activityId}/history`, undefined, { signal }) });
  if (q.isError) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading) return <Spinner />;
  if (!q.data?.length) return <EmptyState compact illustration="history" title="Nenhuma alteração registrada" />;
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {q.data.map((h) => (
        <li key={h.id} className="flex gap-3 border-b border-border py-2 text-sm font-normal">
          <time className="w-24 flex-none text-sm text-muted-foreground md:w-32" dateTime={h.createdAt}>{dateTime(h.createdAt)}</time>
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{h.text}</span>
        </li>
      ))}
    </ul>
  );
}

function ApplyWorkflowModal({ activityId, onClose, onDone }: { activityId: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['workflows'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ id: string; title: string; stepCount: number }[]>('/workflows', undefined, { signal }) });
  const [wf, setWf] = useState('');
  const [saving, setSaving] = useState(false);
  const options = useMemo(() => (q.data ?? []).map((w) => ({ value: w.id, label: `${w.title} (${w.stepCount} atividade${w.stepCount === 1 ? '' : 's'})` })), [q.data]);
  const editor = useEditorGuard({ wf }, saving);
  const requestClose = () => editor.close(onClose);
  return (
    <Modal dividers={false}
      open
      onClose={requestClose}
      width={560}
      smallTitle
      title="Adicionar workflow"
      footer={
        <>
          <Button variant="outline" onClick={requestClose}>Cancelar</Button>
          <Button
            variant="default"
            loading={saving}
            disabled={!wf}
            onClick={async () => {
              setSaving(true);
              const toastId = toast.loading('Aplicando workflow…');
              try {
                const r = await api.post<{ created: number }>(`/activities/${activityId}/apply-workflow`, { workflowId: wf });
                toast.success(`${r.created} atividade(s) criada(s) pelo workflow.`, { id: toastId });
                onDone();
                editor.commit();
                onClose();
              } catch (e) {
                toast.error(errorMessage(e), { id: toastId });
              } finally {
                setSaving(false);
              }
            }}
          >
            Aplicar
          </Button>
        </>
      }
    >
      {q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : q.isLoading ? (
        <Spinner />
      ) : !q.data?.length ? (
        <EmptyState compact illustration="workflow" title="Você ainda não possui workflows" description="Crie listas de atividades predefinidas para facilitar o cumprimento dos seus prazos e audiências." action={<Button onClick={() => navigate('/app/workflows/new')}>Criar workflow</Button>} />
      ) : (
        <Field label="Workflow" required hint="As datas das atividades são calculadas a partir da data desta atividade (dias úteis consideram feriados).">
          <Select value={wf} onChange={(e) => setWf(e.target.value)} placeholder="Selecione" options={options} />
        </Field>
      )}
    </Modal>
  );
}
