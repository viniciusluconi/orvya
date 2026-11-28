import { ProgressBar } from '@orvya/ui';
import { Tooltip } from '@orvya/ui';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { draftRegistry } from '@orvya/ui';
import { TabPanel } from '@orvya/ui';
import { ActivityTypeIcon } from '@/components/ActivityTypeIcon';
import { ErrorCard } from '@/components/ErrorCard';
import { useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ACTIVITY_STATUS_LABEL, ACTIVITY_TYPE_LABEL, ACTIVITY_TYPES, MODALITY_LABEL, PRIORITY_LABEL, PRIORITY_LEVELS, RECURRENCE_LABEL } from '@orvya/shared';
import { PriorityFlag } from './PriorityFlag';
import {
  rowActionHover,
  rowActionsClass,
  Icon,
  Avatar, avatarInitials,
  Badge,
  Button,
  Checkbox,
  DateTimeCalendar,
  Dropdown,
  EmptyState,
  Field,
  RowActionButton,
  MiniCalendar,
  Modal,
  Popover,
  RichTextView,
  Spinner,
  Segmented,
  TextInput,
  addDaysIso,
  nextWeekdayIso,
  useConfirm,
  useToast,
} from '@orvya/ui';
import { useQuickAdd } from '@/app/quickAdd';
import { api, errorMessage } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import { dateTime, relative, todayIso } from '@/lib/format';
import { useMembers, useTeams } from '@/lib/lookups';
import { useLiveEvents } from '@/modules/alerts/live';
import { TYPE_COLOR, TYPE_NOUN, activitySchedule, invalidateActivities, reopenConfirm, rescheduleActivity, responsibleName, whenLabel, type Activity, type ActivityDetail, type Checklist, type CommentRow } from './api';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { cn } from '@orvya/ui/lib/utils';
import { ResponsibleAvatar } from './ResponsibleAvatar';
import { inlineClass } from './classes';
import { ActivityAttachments } from './ActivityAttachments';
import { completeActivity, useCancellationPrompt, useCompletionPrompt, type CompletionInput } from './ActivityCompletion';
import { ActivityDescriptionEditor, useActivityNotes } from './ActivityDescriptionEditor';
import { ActivityResult } from './ActivityResult';
import { ActivityCompletionButton } from './ActivityCompletionButton';
import { CommentInput } from './CommentInput';
import { CommentText } from './CommentText';
import { ActivityReminderButton } from './ActivityReminderButton';

// Data, responsável e prioridade sem moldura nem fundo, alinhados ao rótulo; nos editáveis, o hover só escurece o texto
// e a seta (do cinza para a cor do texto).
// Campos do painel (data, responsável, prioridade): texto e ícones em cinza escuro, ícones e seta com 16 px (a escala `xs`,
// junto do texto de 14 px), no lugar dos 11 px das etiquetas.
const fieldBadgeClass = 'justify-start px-0 text-left text-sm font-normal normal-case outline-0 text-foreground/85 [&>:is(svg,[data-symbol])]:size-3! [&:is(a,button):hover]:bg-transparent [&:is(a,button):hover]:text-foreground';

type Tab = 'documents' | 'activities' | 'checklists' | 'comments' | 'history';

/** Caixa dos checklists e do formulário de novo checklist: borda fina, cantos de 8 px, 8 × 12 px por dentro e 8 px entre as partes. */
const checklistBox = 'flex max-w-full min-w-0 flex-col gap-2 rounded-lg border border-border bg-background px-3 py-2';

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
  const q = useQuery({ queryKey: ['activity', id], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<ActivityDetail>(`/activities/${id}`, undefined, { signal }), retry: false });
  const a = q.data;
  const notes = useActivityNotes(a);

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
    const dateBadge = <Badge className={cn(fieldBadgeClass, a.overdue && 'text-destructive-soft-foreground')} wrap tone={a.overdue ? 'danger' : 'neutral'}><Icon name="calendar-alt" />{dateLabel}</Badge>;
    // Registro: só o texto, a data informada, o responsável e quem inseriu e quando.
    if (a.type === 'RECORD')
      return (
        <>
          <div className="flex max-w-full min-w-0 flex-col gap-3 border-b border-border px-4 py-5 md:px-5">
            <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
              <Meta label="Data">{dateBadge}</Meta>
              <Meta label="Responsável"><Badge className={fieldBadgeClass} wrap>{responsibleName(a, name)}</Badge></Meta>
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
        <div className="flex max-w-full min-w-0 flex-col gap-3 px-4 pt-5 md:px-5">
          <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            <Meta label="Data">
              {p.canEdit ? <ScheduleButton label={dateLabel} activity={a} onPick={reschedule} /> : dateBadge}
            </Meta>
            <Meta label="Responsável">
              <ResponsibleEditor id={a.responsibleId} teamId={a.responsibleTeamId} meId={me.user.id} label={responsibleName(a, name)} disabled={!p.canEdit} onChange={quick} />
            </Meta>
            <Meta label="Status">{a.overdue ? 'Atrasada' : ACTIVITY_STATUS_LABEL[a.status]}</Meta>
            <Meta label="Prioridade">
              <PriorityEditor value={a.priority} disabled={!p.canEdit} onChange={(priority) => quick({ priority })} />
            </Meta>
            <Meta label="Criado por">{name(a.createdById)}</Meta>
            {a.participantIds.length > 0 && <Meta label="Envolvidos">{a.participantIds.map((u) => name(u)).join(', ')}</Meta>}
            {(a.location || a.modality) && <Meta label="Local">{[a.location, a.modality ? MODALITY_LABEL[a.modality as keyof typeof MODALITY_LABEL] : null].filter(Boolean).join(' · ')}</Meta>}
            {(a.courthouse || a.courtRoom) && <Meta label="Fórum">{[a.courthouse, a.courtRoom].filter(Boolean).join(' — ')}</Meta>}
            {a.meetingUrl && <Meta label="Sala virtual"><a href={a.meetingUrl} target="_blank" rel="noopener noreferrer" className="inline-link [overflow-wrap:anywhere]">Acessar sala virtual</a></Meta>}
            {/* O mesmo "Avisar com antecedência" do formulário: "1 dia antes", "2 horas antes". */}
            {a.alertAmount && <Meta label="Aviso">{`${a.alertAmount} ${a.alertUnit === 'HOURS' ? (a.alertAmount === 1 ? 'hora' : 'horas') : a.alertAmount === 1 ? 'dia' : 'dias'} antes`}</Meta>}

          </div>
        </div>
        <div className="flex max-w-full min-w-0 flex-1 flex-col gap-4 px-4 py-5 md:px-5 [&>*]:max-w-full [&>*]:min-w-0">
          <ActivityDescriptionEditor notes={notes} canEdit={p.canEdit} />
          <ActivityResult activity={a} block />
          <Segmented<Tab> idPrefix="tabs-activityoverlay-1"
            ariaLabel="Seções da atividade"
            value={tab}
            onChange={guardedTab}
            options={[
              { value: 'documents', label: `Documentos${a.attachments?.length ? ` (${a.attachments.length})` : ''}` },
              { value: 'activities', label: `Atividades${a.children.length ? ` (${a.children.length})` : ''}` },
              { value: 'checklists', label: `Checklists${a.checklists.length ? ` (${a.checklists.length})` : ''}` },
              { value: 'comments', label: `Comentários${a.commentCount ? ` (${a.commentCount})` : ''}` },
              { value: 'history', label: 'Histórico' },
            ]}
          />{/* Documentos já têm a área de envio com borda pontilhada; nas demais abas, o bloco ganha a linha contínua cinza clara, no
            mesmo raio e com o mesmo tamanho inicial da área de envio (16 px de respiro e a linha de 20 px do estado vazio, com
            a ação na altura do texto). */}
          <TabPanel idPrefix="tabs-activityoverlay-1" value={tab} className={tab === 'documents' ? undefined : 'rounded-lg border border-border p-4 [&_[data-slot=empty]]:p-0 [&_[data-slot=empty-content]_[data-slot=button]]:h-5'}>
          {tab === 'activities' && (
            <SubActivities
              a={a}
              onOpen={openActivity}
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
          <Button variant="outline" className="sm:mr-auto" icon={<Icon name="trash-alt" />} disabled={!p.canDelete} onClick={remove}>Excluir</Button>
          <Button variant="default" icon={<Icon name="pen-to-square" />} disabled={!p.canEdit} onClick={() => quickAdd('RECORD', { editId: a.id })}>Editar</Button>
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
        <Button variant="outline" className="sm:mr-auto" icon={<Icon name="trash-alt" />} disabled={!p.canDelete} onClick={remove}>Excluir</Button>
        <Button variant="outline" icon={<Icon name="pen-to-square" />} disabled={!p.canEdit} onClick={() => quickAdd(a.type, { editId: a.id })}>Editar</Button>
        {a.status !== 'CANCELED' && <Button variant="outline" icon={<Icon name="times-circle" />} disabled={!p.canComplete || run.isPending} onClick={() => void cancelCurrent(a)}>{`Cancelar ${TYPE_NOUN[a.type].noun}`}</Button>}
        {/* Observações alteradas: "Salvar" no lugar de "Concluir"; depois de salvar, "Concluir" volta. */}
        {notes.dirty && p.canEdit ? (
          <Button variant="default" icon={<Icon name="check" />} loading={notes.saving} onClick={() => void notes.save()}>Salvar</Button>
        ) : (
          <Button variant="default" icon={<Icon name={done ? 'undo' : 'check'} />} disabled={!p.canComplete || run.isPending} onClick={() => void toggleDone()}>
            {done ? 'Reabrir' : 'Concluir'}
          </Button>
        )}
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
                    <a data-slot="link" className="text-sm font-semibold text-foreground no-underline hover:text-foreground hover:no-underline" href={`?activity=${b.id}`} onClick={(e) => { e.preventDefault(); openActivity(b.id); }}>{ACTIVITY_TYPE_LABEL[b.type as keyof typeof ACTIVITY_TYPE_LABEL] ?? 'Atividade'}: {b.title}</a>
                  )}
                </span>
              ))}
            </nav>
          )}
  </div> : undefined;

  const accent = a ? TYPE_COLOR[a.type] : 'var(--primary)';
  return (
    <Modal dividers={false} align="top" open onClose={requestClose}
      title={a ? <span className={cn('activity-title', a.status === 'DONE' && 'line-through')}>{a.title}</span> : 'Atividade'} headerExtra={headerExtra} headerActions={headerActions} ariaLabel={a ? `${ACTIVITY_TYPE_LABEL[a.type]}: ${a.title}` : 'Atividade'} accent={accent} unpadded footer={footer()}>
      {content()}
    </Modal>
  );
}

function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-sm font-normal text-muted-foreground">{label}</span>
      <span className="flex min-w-0 flex-wrap items-center gap-2 text-sm [overflow-wrap:anywhere] text-foreground [&_button]:max-w-full [&_button]:whitespace-normal">{children}</span>
    </div>
  );
}

export function ScheduleButton({ activity, onPick, compact, label }: {
  activity: Pick<Activity, 'type' | 'allDay' | 'dueDate' | 'startAt'>;
  onPick: (day: string, startTime?: string) => void;
  compact?: boolean;
  label?: string;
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
      <DateTimeCalendar editableDate value={day} shortcuts={shortcuts}
        timeFields={[{ label: 'Hora de início', value: startTime, required: true }]}
        onApply={(date, [time]) => apply(date, time)} />
    );
  }
  return (
    <>
      {compact ? (
        <RowActionButton ref={ref} label="Reagendar" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)} size="icon-sm">
          <Icon name="calendar-alt" />
        </RowActionButton>
      ) : (
        <Badge className={fieldBadgeClass} wrap asChild>
          <button ref={ref} type="button" aria-label={label ? `Reagendar: ${label}` : undefined} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <Icon name="calendar-alt" />{label ?? 'Agendar'}<Icon name="angle-down" />
          </button>
        </Badge>
      )}
      <Popover variant="calendar" anchor={ref} open={open} onClose={() => setOpen(false)} align="end" role="dialog" label="Reagendar" trapFocus>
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
  if (disabled && !compact) return <Badge className={fieldBadgeClass} wrap>{label}</Badge>;
  return (
    <Dropdown trigger={(props) => compact ? (
      <Tooltip content={icon ? 'Alterar responsável' : label}><ShadButton
        {...props}
        variant="ghost"
        size={icon ? 'icon-sm' : undefined}
        className={cn('disabled:cursor-default disabled:opacity-100', icon && rowActionHover)}
        disabled={disabled || members.isLoading}
        aria-label={icon ? `Alterar responsável (atual: ${label})` : `Trocar responsável ${avatarInitials(label, id === meId)} (atual: ${label})`}
      >
        {icon ? <Icon name="user" /> : <Avatar name={label} me={id === meId} decorative />}
      </ShadButton></Tooltip>
    ) : (
      <Badge className={fieldBadgeClass} wrap asChild>
        <button type="button" {...props} disabled={members.isLoading} aria-label={`Responsável: ${label}`}>
          {label}<Icon name="angle-down" />
        </button>
      </Badge>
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
        disabled: team.id === teamId,
        onClick: () => onChange({ responsibleTeamId: team.id }),
      })),
    ]} />
  );
}

function PriorityEditor({ value, onChange, disabled }: { value: number; onChange: (v: number) => void; disabled?: boolean }) {
  const priority = <><PriorityFlag value={value} />{PRIORITY_LABEL[value] ?? PRIORITY_LABEL[0]}</>;
  if (disabled) return <Badge className={fieldBadgeClass} wrap>{priority}</Badge>;
  return (
    <Dropdown
      trigger={(tp) => (
        <Badge className={fieldBadgeClass} wrap asChild>
          <button type="button" {...tp}>{priority}<Icon name="angle-down" /></button>
        </Badge>
      )}
      items={PRIORITY_LEVELS.map((v) => ({ label: PRIORITY_LABEL[v], icon: <PriorityFlag value={v} size="sm" />, onClick: () => onChange(v), disabled: v === value }))}
    />
  );
}

function SubActivities({ a, onOpen, onToggle }: { a: ActivityDetail; onOpen: (id: string) => void; onToggle: (id: string, done: boolean) => void }) {
  const quickAdd = useQuickAdd();
  const perms = usePerms();
  const me = useMe();
  const { name } = useMembers();
  const types = ACTIVITY_TYPES.filter(type => perms.canCreateActivity(type));
  const addMenu = !perms.readOnly && types.length > 0 && (
    <Dropdown
      align="end"
      trigger={(tp) => (
        <Button variant="link" size="sm" iconRight={<Icon name="angle-down" />} {...tp}>
          Adicionar atividade
        </Button>
      )}
      items={types.map(type => ({
        label: ACTIVITY_TYPE_LABEL[type],
        icon: <ActivityTypeIcon type={type} />,
        onClick: () => quickAdd(type, {
          parentActivityId: a.id,
          matterId: a.matter?.id, matterLabel: a.matter?.title,
          consultationId: a.consultation?.id, consultationLabel: a.consultation?.subject,
        }),
      }))}
    />
  );
  if (!a.children.length)
    return (
      <EmptyState compact dense illustration="tasks" title="Nenhuma atividade vinculada" action={addMenu} />
    );
  return (
    <div className="flex flex-col">
      {addMenu && <div className="mb-3 flex justify-end">{addMenu}</div>}
      {a.children.map((c) => (
        <div key={c.id} className="group/row flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border py-2 last:border-b-0 hover:bg-list-hover">
          <ShadButton variant="ghost" className="activity-title block min-w-0 flex-1 overflow-hidden text-left text-ellipsis" onClick={() => onOpen(c.id)}>
            <span className={c.status !== 'OPEN' ? 'line-through' : undefined}>{c.title}</span>
          </ShadButton>
          <span className={cn(c.overdue && c.status === 'OPEN' ? 'font-normal text-destructive' : 'muted', 'text-sm')}>{whenLabel(c)}</span>
          <div className={cn('ml-auto', rowActionsClass)}>
            <ActivityCompletionButton label={`${c.status !== 'OPEN' ? 'Reabrir' : 'Concluir'} ${c.title}`} status={c.status}
              disabled={!c.permissions.canComplete} onClick={() => onToggle(c.id, c.status !== 'OPEN')} />
          </div>
          <ResponsibleAvatar activity={c} name={name} meId={me.user.id} />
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
  const addButton = can && !creating && <Button variant="link" size="sm" onClick={() => setCreating(true)}>Adicionar checklist</Button>;
  return (
    <div className="stack-sm">
      {a.checklists.length > 0 && addButton && <div className="flex justify-end">{addButton}</div>}
      {creating && (
        <div className={checklistBox}>
          <Field label="Título do checklist" required>
            <TextInput value={title} maxLength={200} autoFocus onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} placeholder="Ex.: Documentos do cliente" />
          </Field>
          {/* Ações só em texto, como nos rodapés dos modais: "Cancelar" em cinza e "Salvar" no azul dos links. */}
          <div className="flex justify-end">
            <Button variant="cancel" size="xs" disabled={creatingBusy} onClick={() => titleEditor.close(() => setCreating(false))}>Cancelar</Button>
            <Button variant="default" size="xs" loading={creatingBusy} onClick={create}>Salvar</Button>
          </div>
        </div>
      )}
      {!a.checklists.length && !creating && (
        <EmptyState compact dense illustration="tasks" title="Nenhum checklist" action={addButton} />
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
    <div className={checklistBox}>
      <div className="flex items-center gap-2">
        <h4 className="m-0 min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">{c.title}</h4>
        <span className="muted text-sm">{doneCount} de {c.items.length}</span>
        {can && (
          <RowActionButton label="Excluir checklist" variant="ghost" onClick={onDelete} size="icon-sm">
            <Icon name="trash-alt" />
          </RowActionButton>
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
            <RowActionButton label="Remover item" aria-label={`Remover item ${i.text}`} variant="ghost" disabled={pending} onClick={() => save(c.items.filter((x) => x.id !== i.id))} size="icon-sm">
              <Icon name="times" />
            </RowActionButton>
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
    </div>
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
    <div className="flex max-w-full min-w-0 flex-col gap-2">
      {q.isError && <ErrorCard error={q.error} onRetry={() => q.refetch()} />}
      {q.isLoading && <Spinner />}
      {q.data?.length === 0 && (
        <EmptyState compact dense illustration="comments" title="Nenhum comentário" description="Mencione colegas para avisá-los." />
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
      <div className="max-w-full min-w-0 border-t border-border pt-2">
        <CommentInput value={text} sending={sending} onSubmit={send} onChange={(value, ids) => { setText(value); setMentions(ids); }} />
      </div>
    </div>
  );
}

function History({ activityId }: { activityId: string }) {
  const q = useQuery({ queryKey: ['activity', activityId, 'history'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<CommentRow[]>(`/activities/${activityId}/history`, undefined, { signal }) });
  if (q.isError) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading) return <Spinner />;
  const refresh = <Button variant="link" size="sm" className="h-auto" onClick={() => void q.refetch()} disabled={q.isFetching}>Atualizar histórico</Button>;
  if (!q.data?.length) return <EmptyState compact dense illustration="history" title="Nenhuma alteração registrada" action={refresh} />;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-end">{refresh}</div>
      <ul className="m-0 flex list-none flex-col p-0">
        {q.data.map((h) => (
          <li key={h.id} className="flex gap-3 border-b border-border py-1.5 text-sm font-normal last:border-b-0">
            <time className="w-28 flex-none text-xs leading-5 text-muted-foreground tabular-nums" dateTime={h.createdAt}>{dateTime(h.createdAt)}</time>
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{h.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
