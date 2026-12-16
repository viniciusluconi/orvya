import { Tooltip } from '@orvya/ui';
import { draftRegistry } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ACTIVITY_STATUS_LABEL,
  ACTIVITY_TYPE_LABEL,
  MODALITY_LABEL,
  PRIORITY_LABEL,
  PRIORITY_LEVELS,
  RECURRENCE_LABEL,
  MODALITIES,
  formatCnj,
} from '@orvya/shared';
import { PriorityFlag } from './PriorityFlag';
import {
  rowActionHover,
  Icon,
  Avatar,
  avatarInitials,
  Badge,
  Button,
  DateTimeCalendar,
  Dropdown,
  EmptyState,
  Field,
  IconButton,
  RowActionButton,
  MiniCalendar,
  Modal,
  Popover,
  RichTextView,
  Spinner,
  addDaysIso,
  nextWeekdayIso,
  useConfirm,
  useToast,
} from '@orvya/ui';
import { useQuickAdd } from '@/app/quickAdd';
import { api, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { dateTime, todayIso } from '@/lib/format';
import { useMembers, useTeams } from '@/lib/lookups';
import { useLiveEvents } from '@/modules/alerts/live';
import {
  TYPE_COLOR,
  TYPE_NOUN,
  activitySchedule,
  invalidateActivities,
  reopenConfirm,
  rescheduleActivity,
  responsibleName,
  whenLabel,
  type Activity,
  type ActivityDetail,
} from './api';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { cn } from '@orvya/ui/lib/utils';
import { ActivityAttachments } from './ActivityAttachments';
import {
  completeActivity,
  useCancellationPrompt,
  useCompletionPrompt,
  type CompletionInput,
} from './ActivityCompletion';
import { ActivityDescriptionEditor, useActivityNotes } from './ActivityDescriptionEditor';
import { ActivityResult, authorSignature } from './ActivityResult';
import { ActivityReminderButton } from './ActivityReminderButton';
import { DeadlineRunBar } from './DeadlineRunBar';
import { deadlineRun, runPath, useDeadlineRun } from './deadlineRun';

// Data, responsável e prioridade sem moldura nem fundo, alinhados ao rótulo; nos editáveis, o hover só escurece o texto
// e a seta (do cinza para a cor do texto).
// Campos do painel (data, responsável, prioridade): texto e ícones em cinza escuro, ícones e seta com 16 px (a escala `xs`,
// junto do texto de 14 px), no lugar dos 11 px das etiquetas.
const fieldBadgeClass =
  'justify-start px-0 text-left text-sm font-normal normal-case outline-0 text-foreground/85 [&>:is(svg,[data-symbol])]:size-3! [&:is(a,button):hover]:bg-transparent [&:is(a,button):hover]:text-foreground';

/** Host global: abre a página flutuante quando a URL contém `?activity=<id>` (doc 02 §5). */
export default function ActivityOverlayHost() {
  const loc = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  // SSE global: atualiza contadores de alertas em tempo real e avisa sobre novos alertas. Os andamentos recebidos
  // (o evento traz `matterId`) ficam só no sino e na página Notificações, sem aviso na tela.
  useLiveEvents((type, data) => {
    if (
      type === 'alert.created' &&
      data?.title &&
      !data.matterId &&
      !window.location.pathname.startsWith('/app/alerts')
    )
      toast.info(
        String(data.title),
        data.link ? { label: 'Ver', onClick: () => navigate(String(data.link)) } : undefined,
      );
  });
  const id = new URLSearchParams(loc.search).get('activity');
  const close = () => {
    // Fechar o painel durante o modo prazo também sai do modo (a barra mora no painel).
    if (deadlineRun.get()) deadlineRun.set(null);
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
  const navigate = useNavigate();
  const runState = useDeadlineRun();
  const runIndex = runState ? runState.items.findIndex((item) => item.id === id) : -1;
  const confirm = useConfirm();
  const requestClose = async () => {
    if (await draftRegistry.requestExit(confirm)) onClose();
  };
  const quickAdd = useQuickAdd();
  const me = useMe();
  const { name } = useMembers();
  const q = useQuery({
    queryKey: ['activity', id],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<ActivityDetail>(`/activities/${id}`, undefined, { signal }),
    retry: false,
  });
  const a = q.data;
  const notes = useActivityNotes(a);

  const refresh = () => invalidateActivities(qc);
  const askCompletion = useCompletionPrompt();
  const askCancellation = useCancellationPrompt();
  const cancelCurrent = async (activity: ActivityDetail) => {
    if (await askCancellation(activity)) onClose();
  };
  // Um aviso por ação: "processando" → resultado (mensagens próprias para concluir, reabrir e cancelar).
  const run = useMutation({
    mutationFn: ({ fn }: { fn: () => Promise<unknown>; loading?: string; done?: string }) => fn(),
    onMutate: ({ loading }) => toast.loading(loading ?? 'Atualizando atividade…'),
    onSuccess: (_r, { done }, toastId) => {
      toast.success(done ?? 'Atividade atualizada.', { id: toastId });
      refresh();
    },
    onError: (e, _v, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });
  const quick = (body: Record<string, unknown>) =>
    run.mutate({ fn: () => api.patch(`/activities/${id}/quick`, body) });
  // Local e aviso não estão na edição rápida: vão pela edição completa, só com os campos alterados e a versão exibida.
  const edit = (body: Record<string, unknown>) =>
    run.mutate({
      fn: () => api.put(`/activities/${id}?scope=this`, body, { 'If-Match': String(q.data?.version ?? '') }),
    });
  const reschedule = (day: string, startTime?: string) =>
    run.mutate({ fn: () => rescheduleActivity(id, day, startTime), loading: 'Reagendando atividade…' });
  const reopen = (activityId: string) =>
    run.mutate({
      fn: () => api.post(`/activities/${activityId}/reopen`),
      loading: 'Reabrindo atividade…',
      done: 'Atividade reaberta.',
    });
  const complete = (activityId: string, input: CompletionInput, onSuccess?: () => void) =>
    run.mutateAsync(
      {
        fn: () => completeActivity(activityId, input),
        loading: 'Concluindo atividade…',
        done: 'Atividade concluída.',
      },
      { onSuccess },
    );

  // Modo prazo: Concluir e Reprogramar avançam; na última, a fila termina e o painel fecha.
  const goTo = (index: number) => {
    if (!runState) return;
    const next = { ...runState, index };
    deadlineRun.set(next);
    navigate(runPath(next, index), { replace: true });
  };
  const exitRun = () => {
    const returnTo = runState?.returnTo;
    deadlineRun.set(null);
    if (returnTo) navigate(returnTo, { replace: true });
    else onClose();
  };
  const advance = () => {
    if (!runState) return;
    if (runIndex < runState.items.length - 1) return goTo(runIndex + 1);
    toast.success(
      `Pronto: você passou pelas ${runState.items.length} atividades de ${runState.label.toLowerCase()}.`,
    );
    exitRun();
  };
  const runBar =
    runState && runIndex >= 0 ? (
      <DeadlineRunBar
        run={runState}
        index={runIndex}
        busy={run.isPending}
        canComplete={!!a && a.status === 'OPEN' && a.permissions.canComplete}
        reschedule={
          a && a.permissions.canEdit && a.status === 'OPEN' ? (
            <ScheduleButton
              button
              label="Reprogramar"
              activity={a}
              disabled={run.isPending}
              onPick={(day, startTime) =>
                void run
                  .mutateAsync({
                    fn: () => rescheduleActivity(id, day, startTime),
                    loading: 'Reprogramando…',
                    done: 'Atividade reprogramada.',
                  })
                  .then(advance, () => undefined)
              }
            />
          ) : undefined
        }
        onGo={goTo}
        onComplete={() => {
          if (!a) return;
          void askCompletion(a, (input) => complete(a.id, input)).then((input) => {
            if (input) advance();
          });
        }}
        onExit={exitRun}
      />
    ) : undefined;

  const remove = async () => {
    if (!a) return;
    const recurring = !!(a.recurrenceParentId || a.recurrenceRule);
    const ok = await confirm({
      title: 'Deseja excluir esta atividade?',
      message: recurring
        ? 'Somente esta ocorrência será excluída. A atividade ficará na lixeira por 30 dias.'
        : 'A atividade ficará na lixeira por 30 dias e poderá ser restaurada.',
      confirmLabel: 'Excluir mesmo assim',
      danger: true,
    });
    if (!ok) return;
    const toastId = toast.loading(a.type === 'TASK' ? 'Excluindo tarefa…' : 'Excluindo atividade…');
    try {
      await api.del(`/activities/${a.id}`);
      toast.success(a.type === 'TASK' ? 'A tarefa foi excluída.' : 'A atividade foi excluída.', {
        id: toastId,
      });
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
      return (
        <EmptyState
          illustration="not-found"
          title="Atividade não encontrada"
          description="Ela pode ter sido excluída ou você não tem acesso a ela."
        />
      );
    const p = a.permissions;
    const dateLabel = whenLabel(a) || 'Sem data';
    const dateBadge = (
      <Badge
        className={cn(fieldBadgeClass, 'bg-transparent', a.overdue && 'text-destructive')}
        wrap
        tone={a.overdue ? 'danger' : 'neutral'}
      >
        {dateLabel}
        <Icon name="calendar-alt" />
      </Badge>
    );
    // Registro: só o texto, a data informada, o responsável e quem inseriu e quando.
    if (a.type === 'RECORD')
      return (
        <>
          <div className="flex max-w-full min-w-0 flex-col gap-3 border-b border-border px-4 py-5 sm:px-6">
            <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5">
              <Meta label="Data">{dateBadge}</Meta>
              <Meta label="Responsável">
                <Badge className={fieldBadgeClass} wrap>
                  {responsibleName(a, name)}
                </Badge>
              </Meta>
              <Meta label="Registrado por">{name(a.createdById)}</Meta>
              <Meta label="Registrado em">{dateTime(a.createdAt).replace(', ', ' às ')}</Meta>
            </dl>
          </div>
          <div className="max-w-full min-w-0 px-4 py-5 sm:px-6">
            <RichTextView html={a.description} />
          </div>
        </>
      );
    // Uma coluna (desde 29/11/2026): os dados em "Rótulo: valor", um por linha, depois as observações e os anexos.
    const matter = a.matter;
    return (
      <div className="flex max-w-full min-w-0 flex-col gap-5 px-4 py-5 sm:px-6 [&>*]:max-w-full [&>*]:min-w-0">
        <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5">
          {matter && (
            <Meta label="Processo">
              <Link
                to={`/app/matters/${matter.id}`}
                className="text-primary-text no-underline hover:text-primary-text-hover hover:underline"
              >
                {matter.cnjNumber ? formatCnj(matter.cnjNumber) : matter.title}
              </Link>
            </Meta>
          )}
          {matter?.courtDivision && <Meta label="Juízo">{matter.courtDivision}</Meta>}
          {matter?.cnjNumber && matter.title && <Meta label="Partes">{matter.title}</Meta>}
          {a.consultation && (
            <Meta label="Atendimento">
              <Link
                to={`/app/consultations/${a.consultation.id}`}
                className="text-primary-text no-underline hover:text-primary-text-hover hover:underline"
              >
                {a.consultation.subject}
              </Link>
            </Meta>
          )}
          <Meta label="Data">
            {p.canEdit ? <ScheduleButton label={dateLabel} activity={a} onPick={reschedule} /> : dateBadge}
          </Meta>
          <Meta label="Criado por">{name(a.createdById)}</Meta>
          <Meta label="Responsável">
            <ResponsibleEditor
              id={a.responsibleId}
              teamId={a.responsibleTeamId}
              meId={me.user.id}
              label={responsibleName(a, name)}
              disabled={!p.canEdit}
              onChange={quick}
            />
          </Meta>
          <Meta label="Status">{a.overdue ? 'Atrasada' : ACTIVITY_STATUS_LABEL[a.status]}</Meta>
          <Meta label="Prioridade">
            <PriorityEditor
              value={a.priority}
              disabled={!p.canEdit}
              onChange={(priority) => quick({ priority })}
            />
          </Meta>
          {a.participantIds.length > 0 && (
            <Meta label="Envolvidos">{a.participantIds.map((u) => name(u)).join(', ')}</Meta>
          )}
          {(a.type === 'EVENT' || a.type === 'HEARING') && (p.canEdit || a.location || a.modality) && (
            <Meta label="Local">
              <LocalEditor activity={a} disabled={!p.canEdit} onSave={edit} />
            </Meta>
          )}
          {a.meetingUrl && (
            <Meta label="Sala virtual">
              <a
                href={a.meetingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-link [overflow-wrap:anywhere]"
              >
                Acessar sala virtual
              </a>
            </Meta>
          )}
          {/* O mesmo "Avisar com antecedência" do formulário: "1 dia antes", "2 horas antes". */}
          {a.type !== 'TASK' && (p.canEdit || !!a.alertAmount) && (
            <Meta label="Aviso">
              <AlertEditor activity={a} disabled={!p.canEdit} onSave={edit} />
            </Meta>
          )}
        </dl>
        <ActivityDescriptionEditor
          notes={notes}
          canEdit={p.canEdit}
          signature={authorSignature(a.descriptionUpdatedById, a.descriptionUpdatedAt, name)}
        />
        <ActivityResult activity={a} block />
        {/* Só os anexos, no mesmo campo do formulário de edição (desde 29/11/2026, no lugar das abas). */}
        <Field label="Anexos">
          <ActivityAttachments
            activityId={a.id}
            attachments={a.attachments ?? []}
            canEdit={p.canEdit}
            onUpdated={refresh}
          />
        </Field>
      </div>
    );
  };

  // Ações no rodapé (padrão shadcn): Excluir à esquerda, só com a lixeira em vermelho, secundárias em contorno e Concluir/Reabrir como principal.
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
        <div
          role="toolbar"
          aria-label="Ações do registro"
          className="grid w-full grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end [&>:last-child:nth-child(odd)]:col-span-2"
        >
          <IconButton
            label="Excluir"
            className="size-(--icon-md)! justify-self-start self-center p-0 text-destructive! hover:bg-transparent! hover:text-destructive/80! sm:mr-auto"
            disabled={!p.canDelete}
            onClick={remove}
          >
            <Icon name="trash-alt" />
          </IconButton>
          <Button
            variant="default"
            icon={<Icon name="pen-to-square" />}
            disabled={!p.canEdit}
            onClick={() => quickAdd('RECORD', { editId: a.id })}
          >
            Editar
          </Button>
        </div>
      );
    // Concluída ou cancelada: a ação é reabrir (a API devolve as duas para OPEN), como na lista de atividades.
    const done = a.status !== 'OPEN';
    const toggleDone = async () => {
      if (done) {
        if (await confirm(reopenConfirm(a))) reopen(a.id);
        return;
      }
      const input = await askCompletion(a, (input) => complete(a.id, input), onClose);
      if (input) {
        if (runIndex >= 0) advance();
        else onClose();
      }
    };
    return (
      <div
        role="toolbar"
        aria-label="Ações da atividade"
        className="grid w-full grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end [&>:last-child:nth-child(odd)]:col-span-2"
      >
        <IconButton
          label="Excluir"
          className="size-(--icon-md)! justify-self-start self-center p-0 text-destructive! hover:bg-transparent! hover:text-destructive/80! sm:mr-auto"
          disabled={!p.canDelete}
          onClick={remove}
        >
          <Icon name="trash-alt" />
        </IconButton>
        <Button
          variant="outline"
          icon={<Icon name="pen-to-square" />}
          disabled={!p.canEdit}
          onClick={() => quickAdd(a.type, { editId: a.id })}
        >
          Editar
        </Button>
        {a.status !== 'CANCELED' && (
          <Button
            variant="outline"
            icon={<Icon name="times-circle" />}
            disabled={!p.canComplete || run.isPending}
            onClick={() => void cancelCurrent(a)}
          >{`Cancelar ${TYPE_NOUN[a.type].noun}`}</Button>
        )}
        {/* Observações alteradas: "Salvar" no lugar de "Concluir"; depois de salvar, "Concluir" volta. */}
        {notes.dirty && p.canEdit ? (
          <Button
            variant="default"
            icon={<Icon name="check" />}
            loading={notes.saving}
            onClick={() => void notes.save()}
          >
            Salvar
          </Button>
        ) : (
          <Button
            variant="default"
            icon={<Icon name={done ? 'undo' : 'check'} />}
            disabled={!p.canComplete || run.isPending}
            onClick={() => void toggleDone()}
          >
            {done ? 'Reabrir' : 'Concluir'}
          </Button>
        )}
      </div>
    );
  };

  const headerActions = a ? <>{a.type !== 'RECORD' && <ActivityReminderButton activity={a} />}</> : undefined;
  // Processo e atendimento ficam na lista de dados do modal (desde 29/11/2026); no cabeçalho, só a recorrência.
  const headerExtra = a?.recurrenceRule ? (
    <div className="flex min-w-0 flex-col gap-1 text-sm text-muted-foreground">
      <span className="flex items-center gap-2">
        <Icon
          name="repeat"
          size="xs"
          aria-label={RECURRENCE_LABEL[a.recurrenceRule as keyof typeof RECURRENCE_LABEL]}
        />
      </span>
    </div>
  ) : undefined;

  const accent = a ? TYPE_COLOR[a.type] : 'var(--primary)';
  return (
    <Modal
      dividers={false}
      align="top"
      open
      onClose={requestClose}
      title={
        a ? (
          <span className={cn('activity-title', a.status === 'DONE' && 'line-through')}>{a.title}</span>
        ) : (
          'Atividade'
        )
      }
      headerExtra={headerExtra}
      headerActions={headerActions}
      ariaLabel={a ? `${ACTIVITY_TYPE_LABEL[a.type]}: ${a.title}` : 'Atividade'}
      accent={accent}
      unpadded
      banner={runBar}
      footer={footer()}
    >
      {content()}
    </Modal>
  );
}

/** Um dado da atividade em "Rótulo: valor", numa linha de 20 px da grade de duas colunas (`<dl>`), 2 px entre as linhas. */
function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-sm font-normal text-muted-foreground">{label}:</dt>
      <dd className="m-0 flex min-h-5 min-w-0 flex-wrap items-center gap-2 text-sm [overflow-wrap:anywhere] text-foreground [&_button]:h-5 [&_button]:max-w-full [&_button]:whitespace-normal">
        {children}
      </dd>
    </div>
  );
}

export function ScheduleButton({
  activity,
  onPick,
  compact,
  label,
  button,
  disabled,
}: {
  activity: Pick<Activity, 'type' | 'allDay' | 'dueDate' | 'startAt'>;
  onPick: (day: string, startTime?: string) => void;
  compact?: boolean;
  label?: string;
  /** Botão com texto (ex.: "Reprogramar" na barra do modo prazo), no lugar do selo com a data. */
  button?: boolean;
  disabled?: boolean;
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
    calendar =
      startTime === undefined ? (
        <MiniCalendar value={day} shortcuts={shortcuts} onSelect={apply} />
      ) : (
        <DateTimeCalendar
          editableDate
          value={day}
          shortcuts={shortcuts}
          timeFields={[{ label: 'Hora de início', value: startTime, required: true }]}
          onApply={(date, [time]) => apply(date, time)}
        />
      );
  }
  return (
    <>
      {button ? (
        <Button
          ref={ref}
          variant="outline"
          size="sm"
          icon={<Icon name="calendar-alt" />}
          aria-haspopup="dialog"
          aria-expanded={open}
          disabled={disabled}
          onClick={() => setOpen((o) => !o)}
        >
          {label ?? 'Reagendar'}
        </Button>
      ) : compact ? (
        <RowActionButton
          ref={ref}
          label="Reagendar"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          size="icon-sm"
        >
          <Icon name="calendar-alt" />
        </RowActionButton>
      ) : (
        // Data e hora sem o fundo do selo (10/12/2026), como os outros campos da janela.
        <Badge className={cn(fieldBadgeClass, 'bg-transparent')} wrap asChild>
          <button
            ref={ref}
            type="button"
            aria-label={label ? `Reagendar: ${label}` : undefined}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            {/* Data e hora, depois o calendário e a seta (desde 29/11/2026). */}
            {label ?? 'Agendar'}
            <Icon name="calendar-alt" />
            <Icon name="angle-down" />
          </button>
        </Badge>
      )}
      <Popover
        variant="calendar"
        anchor={ref}
        open={open}
        onClose={() => setOpen(false)}
        align="end"
        role="dialog"
        label="Reagendar"
        trapFocus
      >
        {calendar}
      </Popover>
    </>
  );
}

/** Troca o responsável por um usuário ou por uma equipe. */
/** `icon`: botão de ação da lista (ícone em vez do avatar do responsável atual). */
export function ResponsibleEditor({
  id,
  teamId,
  label,
  meId,
  onChange,
  disabled,
  compact,
  icon,
}: {
  id: string | null;
  teamId?: string | null;
  label: string;
  meId: string;
  onChange: (patch: { responsibleId: string } | { responsibleTeamId: string }) => void;
  disabled?: boolean;
  compact?: boolean;
  icon?: boolean;
}) {
  const members = useMembers();
  const { teams } = useTeams();
  const options = members.members.filter((member) => member.status === 'ACTIVE');
  const teamOptions = teams.filter((team) => team.memberIds.length);
  if (disabled && !compact)
    return (
      <Badge className={fieldBadgeClass} wrap>
        {label}
      </Badge>
    );
  return (
    <Dropdown
      trigger={(props) =>
        compact ? (
          <Tooltip content={icon ? 'Alterar responsável' : label}>
            <ShadButton
              {...props}
              data-row-action={icon ? '' : undefined}
              variant="ghost"
              size={icon ? 'icon-sm' : undefined}
              className={cn('disabled:cursor-default disabled:opacity-100', icon && rowActionHover)}
              disabled={disabled || members.isLoading}
              aria-label={
                icon
                  ? `Alterar responsável (atual: ${label})`
                  : `Trocar responsável ${avatarInitials(label, id === meId)} (atual: ${label})`
              }
            >
              {icon ? <Icon name="user" /> : <Avatar name={label} me={id === meId} decorative />}
            </ShadButton>
          </Tooltip>
        ) : (
          <Badge className={fieldBadgeClass} wrap asChild>
            <button
              type="button"
              {...props}
              disabled={members.isLoading}
              aria-label={`Responsável: ${label}`}
            >
              {label}
              <Icon name="angle-down" />
            </button>
          </Badge>
        )
      }
      items={[
        ...(teamOptions.length ? [{ group: 'Usuários' }] : []),
        ...(options.length
          ? options.map((member) => ({
              label: `${member.name}${member.userId === meId ? ' (eu)' : ''}${member.userId === id ? ' · atual' : ''}`,
              disabled: member.userId === id,
              onClick: () => onChange({ responsibleId: member.userId }),
            }))
          : [
              {
                label: members.isError
                  ? 'Não foi possível carregar os usuários'
                  : 'Nenhum usuário disponível',
                disabled: true,
              },
            ]),
        ...(teamOptions.length ? [{ group: 'Equipes' }] : []),
        ...teamOptions.map((team) => ({
          label: `${team.name}${team.id === teamId ? ' · atual' : ''}`,
          disabled: team.id === teamId,
          onClick: () => onChange({ responsibleTeamId: team.id }),
        })),
      ]}
    />
  );
}

function PriorityEditor({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  // Só o nome da prioridade, sem a bandeira (desde 29/11/2026); a bandeira continua nas opções do menu.
  const priority = <>{PRIORITY_LABEL[value] ?? PRIORITY_LABEL[0]}</>;
  if (disabled)
    return (
      <Badge className={fieldBadgeClass} wrap>
        {priority}
      </Badge>
    );
  return (
    <Dropdown
      trigger={(tp) => (
        <Badge className={fieldBadgeClass} wrap asChild>
          <button type="button" {...tp}>
            {priority}
            <Icon name="angle-down" />
          </button>
        </Badge>
      )}
      items={PRIORITY_LEVELS.map((v) => ({
        label: PRIORITY_LABEL[v],
        icon: <PriorityFlag value={v} size="sm" />,
        onClick: () => onChange(v),
        disabled: v === value,
      }))}
    />
  );
}

const alertLabel = (amount: number | null, unit: string | null) =>
  amount
    ? `${amount} ${unit === 'HOURS' ? (amount === 1 ? 'hora' : 'horas') : amount === 1 ? 'dia' : 'dias'} antes`
    : 'Sem aviso';

/** "Avisar com antecedência" do formulário, editado no modal por opções prontas (prazo só em dias). */
function AlertEditor({
  activity: a,
  disabled,
  onSave,
}: {
  activity: ActivityDetail;
  disabled?: boolean;
  onSave: (body: Record<string, unknown>) => void;
}) {
  const label = alertLabel(a.alertAmount, a.alertUnit);
  if (disabled) return <>{label}</>;
  const options: [number | null, 'HOURS' | 'DAYS' | null][] =
    a.type === 'DEADLINE'
      ? [
          [null, null],
          [1, 'DAYS'],
          [2, 'DAYS'],
          [3, 'DAYS'],
          [5, 'DAYS'],
          [7, 'DAYS'],
        ]
      : [
          [null, null],
          [1, 'HOURS'],
          [2, 'HOURS'],
          [1, 'DAYS'],
          [2, 'DAYS'],
          [7, 'DAYS'],
        ];
  return (
    <Dropdown
      trigger={(tp) => (
        <Badge className={fieldBadgeClass} wrap asChild>
          <button type="button" aria-label={`Aviso: ${label}`} {...tp}>
            {label}
            <Icon name="angle-down" />
          </button>
        </Badge>
      )}
      items={options.map(([amount, unit]) => ({
        label: alertLabel(amount, unit),
        disabled: amount === (a.alertAmount ?? null) && (amount === null || unit === a.alertUnit),
        onClick: () => onSave({ alertAmount: amount, alertUnit: unit }),
      }))}
    />
  );
}

/**
 * Local do evento ou da audiência: o clique abre direto a lista das modalidades e a escolhida é gravada na hora (desde
 * 30/11/2026; antes um painel com a lista de seleção e o endereço). O endereço já gravado fica como está.
 */
function LocalEditor({
  activity: a,
  disabled,
  onSave,
}: {
  activity: ActivityDetail;
  disabled?: boolean;
  onSave: (body: Record<string, unknown>) => void;
}) {
  const label =
    [a.location, a.modality ? MODALITY_LABEL[a.modality as keyof typeof MODALITY_LABEL] : null]
      .filter(Boolean)
      .join(' · ') || 'Não informado';
  if (disabled) return <>{label}</>;
  return (
    <Dropdown
      trigger={(tp) => (
        <Badge className={fieldBadgeClass} wrap asChild>
          <button type="button" aria-label={`Local: ${label}`} {...tp}>
            {label}
            <Icon name="angle-down" />
          </button>
        </Badge>
      )}
      items={MODALITIES.map((m) => ({
        label: MODALITY_LABEL[m],
        icon: <Icon name="check" className={m === a.modality ? undefined : 'invisible'} />,
        disabled: m === a.modality,
        onClick: () => onSave({ modality: m }),
      }))}
    />
  );
}
