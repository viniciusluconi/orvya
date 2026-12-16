import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Dropdown,
  Field,
  FormStack,
  Icon,
  Modal,
  ModalActions,
  Select,
  TextInput,
  useToast,
} from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import { useMembers, useTeams } from '@/lib/lookups';
import { invalidateActivities, useTaskLists, type Activity, type TaskList } from '@/modules/activities/api';
import { listClass, rowClass, rowMainClass, rowMetaClass, titlePlainClass } from './classes';
import { date } from '@/lib/format';

/** Cria fila: administrador ou coordenador (o servidor confere de novo). */
export function useCanCreateQueue() {
  const perms = usePerms();
  return !perms.readOnly && (perms.can('admin.access') || perms.can('records.editOthers'));
}

/** Atalhos das filas da equipe no topo de Tarefas: quantas em aberto e quantas sem responsável. */
export function QueueShortcuts() {
  const lists = useTaskLists();
  const queues = (lists.data ?? []).filter((l) => l.isQueue);
  if (queues.length === 0) return null;
  return (
    <nav aria-label="Filas da equipe" className="mb-5 flex flex-wrap gap-2">
      {queues.map((q) => (
        <Link
          key={q.id}
          to={`/app/workspace?list=${q.id}`}
          className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted"
        >
          <Icon name="users" />
          <span className="font-medium">{q.name}</span>
          {(q.unassignedCount ?? 0) > 0 ? (
            <Badge tone="warning">{q.unassignedCount} sem responsável</Badge>
          ) : (
            <span className="text-muted-foreground">{q.openCount} em aberto</span>
          )}
        </Link>
      ))}
    </nav>
  );
}

/**
 * Painel da fila aberta em Tarefas: as tarefas sem responsável, com "Pegar" para os membros e "Atribuir" e o rodízio para
 * quem gerencia a fila. As demais tarefas da fila seguem na lista de baixo, como em qualquer lista.
 */
export function QueuePanel({ list, items }: { list: TaskList; items: Activity[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const me = useMe();
  const perms = usePerms();
  const { teams } = useTeams();
  const { members } = useMembers();
  const team = teams.find((t) => t.id === list.teamId);
  const isMember = !!team?.memberIds.includes(me.user.id);
  const teamMembers = members.filter((m) => m.status === 'ACTIVE' && team?.memberIds.includes(m.userId));
  // Tarefas sem responsável desta página; a contagem da fila inteira (só o que a pessoa vê) vem de /task-lists.
  const unassigned = items.filter((a) => a.status === 'OPEN' && !a.responsibleId);
  const waiting = Math.max(list.unassignedCount ?? 0, unassigned.length);
  const refresh = () => {
    invalidateActivities(qc);
    void qc.invalidateQueries({ queryKey: ['task-lists'] });
  };
  const act = useMutation({
    mutationFn: (fn: () => Promise<string>) => fn(),
    onSuccess: (message) => {
      toast.success(message);
      refresh();
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      refresh();
    },
  });
  const readOnly = perms.readOnly;

  return (
    <section aria-label="Fila da equipe" className="mb-6 rounded-md border border-border p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-sm text-muted-foreground">
          Fila da equipe {list.teamName ?? ''}. As tarefas ficam sem responsável até alguém pegar.
        </p>
        {list.canManage && !readOnly && (
          <Button
            variant="outline"
            size="sm"
            icon={<Icon name="sync-alt" />}
            disabled={waiting === 0 || act.isPending}
            onClick={() =>
              act.mutate(async () => {
                const r = await api.post<{ assigned: number }>(`/task-lists/${list.id}/distribute`);
                return r.assigned === 1
                  ? '1 tarefa distribuída.'
                  : `${r.assigned} tarefas distribuídas em rodízio.`;
              })
            }
          >
            Distribuir em rodízio
          </Button>
        )}
      </div>
      {unassigned.length === 0 ? (
        <p className="m-0 text-sm">
          {waiting > 0
            ? `${waiting} sem responsável em outras páginas da lista.`
            : 'Nenhuma tarefa sem responsável.'}
        </p>
      ) : (
        <ul className={listClass} aria-label="Sem responsável">
          {unassigned.map((a) => (
            <li key={a.id} className={rowClass}>
              <div className={rowMainClass}>
                <span className={titlePlainClass}>{a.title}</span>
                {a.dueDate && <span className={rowMetaClass}>Vence em {date(a.dueDate)}</span>}
              </div>
              {!readOnly && (
                <div className="flex items-center gap-2">
                  {isMember && (
                    <Button
                      size="sm"
                      disabled={act.isPending}
                      onClick={() =>
                        act.mutate(async () => {
                          await api.post(`/activities/${a.id}/claim`);
                          return 'A tarefa é sua agora.';
                        })
                      }
                    >
                      Pegar
                    </Button>
                  )}
                  {list.canManage && teamMembers.length > 0 && (
                    <Dropdown
                      align="end"
                      trigger={(p) => (
                        <Button size="sm" variant="outline" disabled={act.isPending} {...p}>
                          Atribuir
                        </Button>
                      )}
                      items={teamMembers.map((m) => ({
                        label: m.name,
                        onClick: () =>
                          act.mutate(async () => {
                            await api.post(`/activities/${a.id}/assign`, { userId: m.userId });
                            return `Tarefa passada para ${m.name}.`;
                          }),
                      }))}
                    />
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Nova fila da equipe: nome e equipe (com membros). */
export function NewQueueModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { teams } = useTeams();
  const options = teams.filter((t) => t.memberIds.length > 0);
  const [name, setName] = useState('');
  const [teamId, setTeamId] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => api.post<TaskList>('/task-lists/queues', { name, teamId }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['task-lists'] });
      toast.success('Fila criada. Os membros da equipe a veem em Tarefas.');
      onClose();
    },
    onError: (e) => {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(errorMessage(e));
    },
  });
  const submit = () => {
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = 'Obrigatório';
    if (!teamId) next.teamId = 'Escolha a equipe';
    setErrors(next);
    if (Object.keys(next).length === 0 && !save.isPending) save.mutate();
  };
  return (
    <Modal
      open
      size="narrow"
      onClose={onClose}
      title="Nova fila da equipe"
      footer={
        <ModalActions
          onCancel={onClose}
          cancelDisabled={save.isPending}
          confirmLabel="Criar fila"
          onConfirm={submit}
          loading={save.isPending}
        />
      }
    >
      <FormStack>
        <Field
          label="Nome"
          required
          htmlFor="queue-name"
          error={errors.name}
          hint="Ex.: Triagem, Atendimento inicial."
        >
          <TextInput
            id="queue-name"
            value={name}
            maxLength={60}
            invalid={!!errors.name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field
          label="Equipe"
          required
          htmlFor="queue-team"
          error={errors.teamId}
          hint="Os membros veem a fila em Tarefas e pegam as tarefas dela."
        >
          <Select
            id="queue-team"
            value={teamId}
            invalid={!!errors.teamId}
            placeholder="Escolha"
            onChange={(e) => setTeamId(e.target.value)}
            options={options.map((t) => ({ value: t.id, label: t.name }))}
          />
        </Field>
      </FormStack>
    </Modal>
  );
}
