import { useRecordSelection } from '@/components/BulkTable';
import { ErrorCard } from '@/components/ErrorCard';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { date, todayIso } from '@/lib/format';
import { usePagedQuery } from '@/lib/usePagedQuery';
import { ACTIVITY_TYPES, ACTIVITY_TYPE_LABEL } from '@orvya/shared';
import {
  AvatarStack,
  Icon,
  Button,
  Checkbox,
  Dropdown,
  EmptyState,
  FormSection,
  rowActionsClass,
  Pagination,
  Skeleton,
  useToast,
} from '@orvya/ui';
import { useQuickAdd } from '@/app/quickAdd';
import { api, errorMessage } from '@/lib/api';
import { useMembers } from '@/lib/lookups';
import { useMe, usePerms } from '@/lib/auth';
import { ResponsibleAvatar } from '@/modules/activities/ResponsibleAvatar';
import { ActivityList } from '@/modules/activities/ActivityList';
import { invalidateActivities, useTaskLists, type Activity, type Page } from '@/modules/activities/api';
import { InviteColleaguesModal } from './InviteColleaguesModal';
import { SavedViewTabs } from '@/modules/views/SavedViewTabs';
import { WorkspaceOverview } from './WorkspaceOverview';
import { QueuePanel, QueueShortcuts } from './TeamQueues';
import { cn } from '@orvya/ui/lib/utils';
import { listClass, rowClass, rowMainClass, rowMetaClass, titlePlainClass } from './classes';

import { AddButton } from '@/components/AddButton';
/** Parâmetros da URL que as visões salvas de tarefas guardam: a lista de tarefas e as abas padrão. */
const TASK_VIEW_KEYS = ['list', 'mine', 'unassigned'];

/** Título da lista abaixo dos indicadores. */
const listTitle = 'm-0 mb-3 font-heading text-base text-foreground';

/** Nome da lista de tarefas aberta pela URL (`?list=`); enquanto as listas carregam, o nome genérico. */
function TaskListTitle({ id }: { id: string }) {
  const lists = useTaskLists();
  return (
    <h2 className={listTitle}>{lists.data?.find((list) => list.id === id)?.name ?? 'Lista de tarefas'}</h2>
  );
}

export default function WorkspacePage() {
  const [params] = useSearchParams();
  // Uma lista de tarefas ou a lixeira aberta pelo endereço aparece mesmo com o bloco das atividades oculto.
  const pinned = !!params.get('list') || params.get('trash') === '1';
  return <WorkspaceOverview activities={<WorkspaceActivities />} pinActivities={pinned} />;
}

/** Bloco das atividades: as de hoje, uma lista de tarefas ou a lixeira. */
function WorkspaceActivities() {
  const perms = usePerms();
  const navigate = useNavigate();
  const quickAdd = useQuickAdd();
  const lists = useTaskLists();
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const listId = params.get('list') ?? '';
  const trash = params.get('trash') === '1';
  // Abas "Meus" e "Sem responsável" das visões salvas.
  const mine = params.get('mine') === 'true';
  const unassigned = params.get('unassigned') === 'true';
  const queue = lists.data?.find((l) => l.id === listId && l.isQueue) ?? null;

  const [showToday, setShowToday] = useState(true);
  const [showDone, setShowDone] = useState(false);
  const [showCanceled, setShowCanceled] = useState(false);
  const [invite, setInvite] = useState(false);

  // Sem filtro por pessoa: a lista mostra as atividades de todos os responsáveis (limitadas só pela visibilidade do membro).
  // Fora de uma lista de tarefas, as atividades do dia (data no fuso do usuário) e as abertas atrasadas; os
  // outros dias ficam na Agenda.
  const today = todayIso();
  const filters = {
    types: listId ? 'TASK' : undefined,
    taskListId: listId || undefined,
    from: listId ? undefined : today,
    to: listId ? undefined : today,
    includeOverdue: listId ? undefined : true,
    mine: mine || undefined,
    unassigned: unassigned || undefined,
  };
  const {
    query: q,
    rows: items,
    total,
    pagination,
  } = usePagedQuery({
    queryKey: ['activities', 'workspace', filters],
    queryFn: (page, signal) => api.get<Page<Activity>>('/activities', { ...filters, ...page }, { signal }),
    enabled: !trash,
  });
  const trashQ = useInfiniteQuery({
    queryKey: ['activities', 'trash'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Page<Activity & { purgeAt: string }>>('/activities/trash', undefined, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: () => null,
    enabled: trash,
  });
  // Distingue o estado inicial do módulo de um dia sem atividades.
  const any = useQuery({
    queryKey: ['activities', 'workspace', 'any'],
    queryFn: ({ signal }) => api.get<Page<Activity>>('/activities', { limit: 1 }, { signal }),
    enabled: !trash && !listId,
  });
  const unfiltered = !listId && !mine && !unassigned;
  const empty =
    q.isSuccess &&
    unfiltered &&
    total === 0 &&
    any.isSuccess &&
    (any.data.total ?? any.data.items.length) === 0;
  const open = items.filter((i) => i.status === 'OPEN');
  const done = items.filter((i) => i.status === 'DONE');
  const canceled = items.filter((i) => i.status === 'CANCELED');

  const refresh = () => invalidateActivities(qc);
  const act = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onMutate: () => toast.loading('Restaurando atividade…'),
    onSuccess: (message, _v, id) => {
      toast.success(typeof message === 'string' ? message : 'Atividade atualizada.', { id });
      refresh();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const openActivity = (id: string) => {
    const p = new URLSearchParams(params);
    p.set('activity', id);
    setParams(p);
  };

  const creatableTypes = ACTIVITY_TYPES.filter((type) => perms.canCreateActivity(type));
  const addActivity = () =>
    creatableTypes.length > 0 && (
      <Dropdown
        trigger={(props) => <AddButton label="Adicionar atividade" {...props} />}
        items={creatableTypes.map((type) => ({
          label: ACTIVITY_TYPE_LABEL[type],
          onClick: () => quickAdd(type),
        }))}
      />
    );

  return (
    <>
      {perms.can('admin.access') && !perms.readOnly && (
        <Button variant="link" className="hidden" onClick={() => setInvite(true)}>
          Convidar colaboradores
        </Button>
      )}
      <div className="min-w-0">
        <section id="workspace-activities" tabIndex={-1} aria-label="Atividades" className="min-w-0">
          {!trash && (
            <SavedViewTabs
              module="TASKS"
              keys={TASK_VIEW_KEYS}
              pageKey="activities.page"
              defaults={[
                { id: 'all', label: 'Todos', params: {} },
                { id: 'mine', label: 'Meus', params: { mine: 'true' } },
                { id: 'unassigned', label: 'Sem responsável', params: { unassigned: 'true' } },
              ]}
            />
          )}
          {/* Sem atividade nenhuma, o estado vazio já tem o próprio título. */}
          {trash ? (
            <h2 className={listTitle}>Lixeira</h2>
          ) : listId ? (
            <TaskListTitle id={listId} />
          ) : (
            <>
              {/* Filas da equipe de que a pessoa participa: atalhos com o que está sem responsável. */}
              <QueueShortcuts />
              {!empty && open.length === 0 && <h2 className={listTitle}>Atividades de hoje</h2>}
            </>
          )}
          {listId && !trash && queue && q.isSuccess && <QueuePanel list={queue} items={items} />}
          {empty && !trash ? (
            <EmptyState
              illustration="tasks"
              title="Comece adicionando suas atividades"
              action={addActivity()}
              learnMore={
                <>
                  <Button variant="link" asChild>
                    <a
                      href="/app/support"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate('/app/support');
                      }}
                    >
                      Saiba mais sobre o Início
                    </a>
                  </Button>
                  <Button
                    variant="link"
                    onClick={() =>
                      setParams((previous) => {
                        const next = new URLSearchParams(previous);
                        next.set('trash', '1');
                        return next;
                      })
                    }
                    className="whitespace-normal"
                  >
                    Ver lixeira
                  </Button>
                </>
              }
            />
          ) : trash && trashQ.isError && !trashQ.data ? (
            <ErrorCard error={trashQ.error} onRetry={() => trashQ.refetch()} />
          ) : trash ? (
            <TrashList
              items={trashQ.data?.pages.flatMap((p) => p.items) ?? []}
              loading={trashQ.isLoading}
              onRestore={(id) =>
                act.mutate(async () => {
                  await api.post(`/activities/${id}/restore`);
                  return 'A atividade foi restaurada.';
                })
              }
            />
          ) : q.isLoading ? (
            <Skeleton height={48} count={5} />
          ) : q.isError ? (
            <ErrorCard error={q.error} onRetry={() => q.refetch()} />
          ) : (
            <>
              {!items.length && (
                <EmptyState
                  compact
                  illustration="tasks"
                  title={listId ? 'Nenhuma tarefa nesta lista.' : 'Nenhuma atividade para hoje nem atrasada.'}
                  action={
                    !listId && (
                      <Button variant="link" onClick={() => navigate('/app/calendar?view=week')}>
                        Ver a agenda da semana
                      </Button>
                    )
                  }
                />
              )}
              {open.length > 0 &&
                (listId ? (
                  <ActivityList plain embedded adaptive items={open} onOpen={openActivity} />
                ) : (
                  <FormSection
                    collapsible
                    title={`Atividades de hoje (${open.length})`}
                    open={showToday}
                    onOpenChange={setShowToday}
                  >
                    <ActivityList plain embedded adaptive items={open} onOpen={openActivity} />
                  </FormSection>
                ))}
              {done.length > 0 && (
                <FormSection
                  collapsible
                  className="mt-6"
                  title={`Concluídas (${done.length})`}
                  open={showDone}
                  onOpenChange={setShowDone}
                >
                  <ActivityList plain embedded adaptive items={done} onOpen={openActivity} />
                </FormSection>
              )}
              {canceled.length > 0 && (
                <FormSection
                  collapsible
                  className="mt-6"
                  title={`Canceladas (${canceled.length})`}
                  open={showCanceled}
                  onOpenChange={setShowCanceled}
                >
                  <ActivityList plain embedded adaptive items={canceled} onOpen={openActivity} />
                </FormSection>
              )}
              <Pagination {...pagination} />
            </>
          )}
        </section>
        {invite && <InviteColleaguesModal onClose={() => setInvite(false)} />}
      </div>
    </>
  );
}

function TrashList({
  items,
  loading,
  onRestore,
}: {
  items: (Activity & { purgeAt: string })[];
  loading: boolean;
  onRestore: (id: string) => void;
}) {
  const qc = useQueryClient();
  const perms = usePerms();
  const me = useMe();
  const { name } = useMembers();
  const selection = useRecordSelection({
    rows: items,
    rowKey: (row) => row.id,
    onComplete: () => invalidateActivities(qc),
    actions: perms.readOnly
      ? []
      : [
          {
            label: 'Restaurar atividades',
            one: 'Restaurar atividade',
            run: (row) => api.post(`/activities/${row.id}/restore`),
          },
        ],
  });
  if (loading) return <Skeleton height={48} count={3} />;
  return (
    <div>
      <p className="muted text-sm">
        As atividades ficam aqui por 30 dias e depois são removidas definitivamente.
      </p>
      {!items.length ? (
        <EmptyState compact illustration="tasks" title="A lixeira está vazia." />
      ) : (
        <>
          {selection.bar}
          {!perms.readOnly && <div className="mb-3">{selection.pageCheckbox}</div>}
          <ul className={listClass}>
            {items.map((a) => (
              <li key={a.id} className={rowClass} {...selection.rowProps(a)}>
                {!perms.readOnly && (
                  <Checkbox
                    aria-label={`Selecionar ${a.title}`}
                    checked={selection.selected.includes(a.id)}
                    disabled={selection.busy}
                    onCheckedChange={(checked) => selection.toggle(a, checked === true)}
                  />
                )}
                <AvatarStack>
                  <ResponsibleAvatar activity={a} name={name} meId={me.user.id} />
                </AvatarStack>
                <div className={rowMainClass}>
                  <span className={cn(titlePlainClass, 'activity-title')}>{a.title}</span>
                  <div className={rowMetaClass}>
                    <span>Excluída — remoção definitiva em {date(a.purgeAt)}</span>
                  </div>
                </div>
                {!perms.readOnly && (
                  <div className={rowActionsClass}>
                    <Button
                      variant="link"
                      size="sm"
                      icon={<Icon name="undo-alt" />}
                      aria-label={`Restaurar ${a.title}`}
                      onClick={() => onRestore(a.id)}
                    >
                      Restaurar
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
