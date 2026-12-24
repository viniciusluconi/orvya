import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Permissions, PRIORITY_LEVELS } from '@orvya/shared';
import {
  BulkBar,
  Checkbox,
  DateInput,
  Field,
  Icon,
  Modal,
  Select,
  isClockTime,
  useConfirm,
  useToast,
  ModalActions,
} from '@orvya/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '@/lib/api';
import { runBulkItems } from '@/lib/bulkSelection';
import { usePerms } from '@/lib/auth';
import { isCivilDate } from '@/lib/format';
import { useMembers, useTeams } from '@/lib/lookups';
import { hasScheduledTime, invalidateActivities, rescheduleActivity, type Activity } from './api';
import { priorityText } from './PriorityFlag';

type Perms = ReturnType<typeof usePerms>;

/** O que o usuário pode fazer em cada atividade (o servidor manda `permissions`; sem ele, calcula localmente). */
export function activityPermissions(a: Activity, perms: Perms) {
  const member = perms.member;
  const canWrite = !perms.readOnly && !!member;
  const ref = {
    type: a.type,
    createdById: a.createdById,
    responsibleId: a.responsibleId,
    responsibleTeamId: a.responsibleTeamId,
    participantIds: a.participantIds,
  };
  return {
    canEdit: canWrite && (a.permissions?.canEdit ?? Permissions.canEditActivity(member!, ref)),
    canDelete: canWrite && (a.permissions?.canDelete ?? Permissions.canDeleteActivity(member!, ref)),
    canComplete: canWrite && (a.permissions?.canComplete ?? Permissions.canCompleteActivity(member!, ref)),
  };
}

type Selection = {
  /** As caixas das linhas estão abertas. */
  active: boolean;
  /** Ação em andamento: as caixas ficam travadas. */
  busy: boolean;
  open: () => void;
  close: () => void;
  isSelected: (id: string) => boolean;
  toggle: (ids: string[], on: boolean) => void;
};
const SelectionContext = createContext<Selection | null>(null);
/** Seleção em lote da lista; `null` fora de um `ActivityBulkScope` ou para quem só lê. */
export const useActivitySelection = () => useContext(SelectionContext);

/**
 * Caixa do cabeçalho da lista: o primeiro clique só abre as caixas das linhas, sem marcar nada; com elas abertas, marca
 * todas as da página e, com todas marcadas, limpa e fecha.
 */
export function SelectionHeaderCheckbox({ items }: { items: Activity[] }) {
  const selection = useActivitySelection();
  if (!selection) return null;
  const count = selection.active ? items.filter((a) => selection.isSelected(a.id)).length : 0;
  const all = items.length > 0 && count === items.length;
  const label = !selection.active
    ? 'Selecionar atividades'
    : all
      ? 'Cancelar seleção'
      : 'Selecionar todas as atividades da página';
  return (
    <Checkbox
      aria-label={label}
      title={label}
      checked={all ? true : count > 0 ? 'indeterminate' : false}
      disabled={selection.busy}
      onCheckedChange={() => {
        if (!selection.active) selection.open();
        else if (all) selection.close();
        else
          selection.toggle(
            items.map((a) => a.id),
            true,
          );
      }}
    />
  );
}

type Action = 'PRIORITY' | 'RESPONSIBLE' | 'RESCHEDULE';
const TITLES: Record<Action, string> = {
  PRIORITY: 'Alterar prioridade',
  RESPONSIBLE: 'Alterar responsável',
  RESCHEDULE: 'Reagendar',
};
const plural = (n: number) => (n === 1 ? '1 atividade' : `${n} atividades`);
/** Motivo de cada atividade fora da ação: falta de permissão é distinta de situação/tipo que não se aplicam. */
type Skip = { denied: number; ineligible: number; reason: string };
const NO_SKIP: Skip = { denied: 0, ineligible: 0, reason: '' };
const skipNote = ({ denied, ineligible, reason }: Skip, verb: (n: number) => string) =>
  [
    denied > 0 && ` ${plural(denied)} sem permissão para esta ação ${verb(denied)}.`,
    ineligible > 0 && ` ${plural(ineligible)} ${verb(ineligible)}: ${reason}.`,
  ]
    .filter(Boolean)
    .join('');
const notChanged = (n: number) => (n === 1 ? 'não foi alterada' : 'não foram alteradas');

/**
 * Seleção em lote das atividades visíveis (uma ou várias `ActivityList`, como os dias da Agenda) e a
 * barra "Ações" acima delas. Cada item é enviado ao mesmo endpoint da ação individual da linha.
 * As caixas das linhas abrem pela caixa do cabeçalho (`SelectionHeaderCheckbox`).
 */
export function ActivityBulkScope({
  items,
  selectAll = true,
  children,
}: {
  items: Activity[];
  /** Oferece na barra a seleção de todos os `items`; desligue quando eles são só uma página do resultado. */
  selectAll?: boolean;
  children: ReactNode;
}) {
  const perms = usePerms();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const [active, setActive] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const close = () => {
    setActive(false);
    setSelected([]);
  };
  const [action, setAction] = useState<{ action: Action; rows: Activity[]; skip: Skip } | null>(null);
  const byId = useMemo(() => new Map(items.map((a) => [a.id, a])), [items]);
  // Página, filtro ou conclusão tiram a atividade da lista: ela deixa de contar na seleção.
  useEffect(
    () =>
      setSelected((current) =>
        current.every((id) => byId.has(id)) ? current : current.filter((id) => byId.has(id)),
      ),
    [byId],
  );
  const chosen = selected.map((id) => byId.get(id)).filter((a): a is Activity => !!a);
  const allowed = (
    rows: Activity[],
    test: (p: ReturnType<typeof activityPermissions>, a: Activity) => boolean,
  ) => rows.filter((a) => test(activityPermissions(a, perms), a));
  /** Separa as atividades em que a ação se aplica (situação/tipo) das que faltam permissão. */
  const pick = (
    fits: (a: Activity) => boolean,
    reason: string,
    test: (p: ReturnType<typeof activityPermissions>) => boolean,
  ) => {
    const eligible = chosen.filter(fits);
    const rows = allowed(eligible, (p) => test(p));
    return {
      rows,
      skip: { denied: eligible.length - rows.length, ineligible: chosen.length - eligible.length, reason },
    };
  };

  const run = useMutation({
    mutationFn: async ({
      rows,
      label,
      send,
    }: {
      rows: Activity[];
      label: string;
      send: (a: Activity) => Promise<unknown>;
      undo?: (a: Activity) => Promise<unknown>;
      skip: Skip;
    }) => {
      const toastId = toast.loading(`${label} ${plural(rows.length)}…`);
      const result = await runBulkItems(
        rows.map((a) => a.id),
        (id) => send(byId.get(id) ?? rows.find((a) => a.id === id)!),
        (done, total) => {
          if (done < total) toast.loading(`${label} ${plural(total)}… ${done} de ${total}`, { id: toastId });
        },
      );
      return { ...result, toastId };
    },
    onSuccess: ({ succeeded, failed, toastId }, { rows, undo, skip }) => {
      invalidateActivities(qc);
      // Deu tudo certo: as caixas fecham; com falhas, elas seguem abertas e marcadas nas que falharam.
      setSelected(failed.map((f) => f.id));
      if (!failed.length) setActive(false);
      setAction(null);
      const note = skipNote(skip, notChanged);
      const ok = succeeded.length;
      const undoAction =
        undo && ok
          ? {
              label: 'Desfazer',
              onClick: () =>
                void toast
                  .promise(
                    runBulkItems(succeeded, (id) => undo(rows.find((a) => a.id === id)!)),
                    { loading: 'Desfazendo…', success: 'Ação desfeita.' },
                  )
                  .then(() => invalidateActivities(qc))
                  .catch(() => undefined),
            }
          : undefined;
      if (!failed.length)
        toast.success(`${ok === 1 ? '1 atividade atualizada' : `${ok} atividades atualizadas`}.${note}`, {
          id: toastId,
          action: undoAction,
        });
      else if (ok)
        toast.warning(`${ok} de ${ok + failed.length} atividades atualizadas.${note}`, {
          id: toastId,
          description: errorMessage(failed[0].error),
          action: undoAction,
        });
      else
        toast.error(`Nenhuma atividade pôde ser atualizada.${note}`, {
          id: toastId,
          description: errorMessage(failed[0].error),
        });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const apply = (
    { rows, skip }: { rows: Activity[]; skip: Skip },
    label: string,
    send: (a: Activity) => Promise<unknown>,
    undo?: (a: Activity) => Promise<unknown>,
  ) => {
    if (!rows.length)
      return toast.error(
        skip.denied
          ? 'Você não tem permissão para esta ação nas atividades selecionadas.'
          : `Esta ação não se aplica às atividades selecionadas: ${skip.reason}.`,
      );
    run.mutate({ rows, label, send, undo, skip });
  };
  const complete = () =>
    apply(
      pick(
        (a) => a.status === 'OPEN',
        'já estava concluída ou cancelada',
        (p) => p.canComplete,
      ),
      'Concluindo',
      (a) => api.post(`/activities/${a.id}/complete`, {}),
    );
  const reopen = () =>
    apply(
      pick(
        (a) => a.status !== 'OPEN',
        'já estava em aberto',
        (p) => p.canComplete,
      ),
      'Reabrindo',
      (a) => api.post(`/activities/${a.id}/reopen`),
    );
  const remove = async () => {
    const rows = allowed(chosen, (p) => p.canDelete);
    if (!rows.length) return toast.error('Você não tem permissão para excluir as atividades selecionadas.');
    const ok = await confirm({
      title: `Deseja excluir ${plural(rows.length)}?`,
      message: 'As atividades ficarão na lixeira por 30 dias e poderão ser restauradas.',
      confirmLabel: 'Excluir mesmo assim',
      danger: true,
    });
    if (ok)
      apply(
        { rows, skip: { ...NO_SKIP, denied: chosen.length - rows.length } },
        'Excluindo',
        (a) => api.del(`/activities/${a.id}`),
        (a) => api.post(`/activities/${a.id}/restore`),
      );
  };
  // Registros só mudam pelo próprio formulário (sem responsável, data, prioridade em lote).
  const open = (next: Action) =>
    setAction({
      action: next,
      ...pick(
        (a) => a.type !== 'RECORD',
        'registros só mudam pelo próprio formulário',
        (p) => p.canEdit,
      ),
    });

  const selection = useMemo<Selection | null>(
    () =>
      perms.readOnly
        ? null
        : {
            active,
            busy: run.isPending,
            open: () => setActive(true),
            close,
            isSelected: (id) => selected.includes(id),
            toggle: (ids, on) =>
              setSelected((current) =>
                on ? [...new Set([...current, ...ids])] : current.filter((id) => !ids.includes(id)),
              ),
          },
    [perms.readOnly, active, run.isPending, selected],
  );
  const hasOpen = chosen.some((a) => a.status === 'OPEN');
  const hasClosed = chosen.some((a) => a.status !== 'OPEN');

  return (
    <SelectionContext.Provider value={selection}>
      <BulkBar
        count={chosen.length}
        total={items.length}
        onSelectAll={selectAll ? () => setSelected(items.map((a) => a.id)) : undefined}
        onClear={close}
        disabled={run.isPending || !!action}
        actions={[
          { label: 'Concluir', icon: <Icon name="check" />, disabled: !hasOpen, onClick: complete },
          { label: 'Reabrir', icon: <Icon name="undo" />, disabled: !hasClosed, onClick: reopen },
          { separator: true },
          { label: 'Alterar responsável', icon: <Icon name="user" />, onClick: () => open('RESPONSIBLE') },
          { label: 'Reagendar', icon: <Icon name="calendar-alt" />, onClick: () => open('RESCHEDULE') },
          { label: 'Alterar prioridade', icon: <Icon name="exclamation" />, onClick: () => open('PRIORITY') },

          { separator: true },
          { label: 'Excluir', icon: <Icon name="trash-alt" />, danger: true, onClick: () => void remove() },
        ]}
      />
      {children}
      {action && (
        <BulkActivityModal
          key={action.action}
          action={action.action}
          rows={action.rows}
          skip={action.skip}
          pending={run.isPending}
          onClose={() => setAction(null)}
          onApply={(send) => apply(action, 'Atualizando', send)}
        />
      )}
    </SelectionContext.Provider>
  );
}

function BulkActivityModal({
  action,
  rows,
  skip,
  pending,
  onClose,
  onApply,
}: {
  action: Action;
  rows: Activity[];
  skip: Skip;
  pending: boolean;
  onClose: () => void;
  onApply: (send: (a: Activity) => Promise<unknown>) => void;
}) {
  const { members } = useMembers();
  const { teams } = useTeams();
  const [priority, setPriority] = useState('');
  const [responsible, setResponsible] = useState('');
  const [date, setDate] = useState<string | null>(null);
  const [startTime, setStartTime] = useState('');
  const [clearDate, setClearDate] = useState(false);

  const onlyTasks = rows.every((a) => a.type === 'TASK');
  const onlyTimed = rows.length > 0 && rows.every(hasScheduledTime);
  const invalid =
    !rows.length ||
    (action === 'PRIORITY'
      ? !priority
      : action === 'RESPONSIBLE'
        ? !responsible
        : !clearDate && (!isCivilDate(date ?? '') || (onlyTimed && !!startTime && !isClockTime(startTime))));

  const submit = () => {
    if (action === 'PRIORITY')
      onApply((a) => api.patch(`/activities/${a.id}/quick`, { priority: Number(priority) }));
    else if (action === 'RESPONSIBLE') {
      const [kind, id] = responsible.split(':');
      onApply((a) =>
        api.patch(
          `/activities/${a.id}/quick`,
          kind === 'team' ? { responsibleTeamId: id } : { responsibleId: id },
        ),
      );
    } else if (action === 'RESCHEDULE') {
      if (clearDate) onApply((a) => api.post(`/activities/${a.id}/reschedule`, { preset: 'NONE' }));
      else if (date)
        onApply((a) =>
          rescheduleActivity(a.id, date, hasScheduledTime(a) && startTime ? startTime : undefined),
        );
    }
  };

  return (
    <Modal
      open
      title={TITLES[action]}
      onClose={() => {
        if (!pending) onClose();
      }}
      footer={
        <ModalActions
          onCancel={onClose}
          cancelDisabled={pending}
          confirmLabel="Aplicar"
          onConfirm={submit}
          loading={pending}
          disabled={invalid}
        />
      }
    >
      <p>
        {plural(rows.length)} {rows.length === 1 ? 'será alterada' : 'serão alteradas'}.
        {skipNote(skip, (n) => (n === 1 ? 'ficará como está' : 'ficarão como estão'))}
      </p>
      {action === 'PRIORITY' && (
        <Field label="Prioridade">
          <Select
            aria-label="Prioridade"
            placeholder="Selecione"
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            options={PRIORITY_LEVELS.map((level) => ({ value: String(level), label: priorityText(level) }))}
          />
        </Field>
      )}
      {action === 'RESPONSIBLE' && (
        <Field label="Responsável">
          <Select
            aria-label="Responsável"
            placeholder="Selecione"
            value={responsible}
            onChange={(e) => setResponsible(e.target.value)}
            options={[
              ...members
                .filter((m) => m.status === 'ACTIVE')
                .map((m) => ({ value: `user:${m.userId}`, label: m.name })),
              ...teams
                .filter((t) => t.memberIds.length)
                .map((t) => ({ value: `team:${t.id}`, label: t.name })),
            ]}
          />
        </Field>
      )}
      {action === 'RESCHEDULE' && (
        <div className="flex flex-col gap-3">
          <Field
            label={onlyTimed ? 'Nova data e hora' : 'Nova data'}
            hint={
              onlyTimed
                ? 'Sem hora, cada atividade mantém o horário atual.'
                : 'Eventos e audiências mantêm o horário e a duração.'
            }
          >
            <DateInput
              aria-label={onlyTimed ? 'Nova data e hora' : 'Nova data'}
              value={date}
              onChange={setDate}
              disabled={clearDate}
              timeFields={
                onlyTimed
                  ? [{ label: 'Hora de início', value: startTime, onChange: setStartTime }]
                  : undefined
              }
            />
          </Field>
          {onlyTasks && (
            <Checkbox
              checked={clearDate}
              onCheckedChange={(checked) => setClearDate(checked === true)}
              label="Remover a data"
            />
          )}
        </div>
      )}
    </Modal>
  );
}
