import { useRecordSelection } from '@/components/BulkTable';
import { ErrorCard } from '@/components/ErrorCard';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { date, todayIso } from '@/lib/format';
import { usePagedQuery } from '@/lib/usePagedQuery';
import { ACTIVITY_TYPES, ACTIVITY_TYPE_LABEL } from '@orvya/shared';
import { Icon, Avatar, Button, Checkbox, Dropdown, IconButton, Pagination, Skeleton, useToast } from '@orvya/ui';
import { useQuickAdd } from '@/app/quickAdd';
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { ActivityList } from '@/modules/activities/ActivityList';
import { invalidateActivities, useTaskLists, type Activity, type Page } from '@/modules/activities/api';
import { InviteColleaguesModal } from './InviteColleaguesModal';
import { WorkspaceOverview } from './WorkspaceOverview';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { cn } from '@orvya/ui/lib/utils';
import { listClass, noResultsClass, rowClass, rowMainClass, rowMetaClass, titlePlainClass } from './classes';

import { AddButton } from '@/components/AddButton';
/** Botões quadrados da barra de ferramentas da lista. */
const toolbarIcon = 'relative size-9';
/** Botão que expande/recolhe as atividades concluídas ou canceladas. */
const doneToggle = 'h-auto gap-1 px-0 py-2 text-sm text-muted-foreground hover:bg-transparent aria-expanded:bg-transparent dark:hover:bg-transparent has-[>:is(svg,[data-symbol])]:px-0';

const SORTS = [
  { value: '', label: 'Padrão (data)' },
  { value: 'priority:desc', label: 'Prioridade' },
  { value: 'createdAt:desc', label: 'Mais recentes' },
  { value: 'title:asc', label: 'Título (A–Z)' },
];

export default function WorkspacePage() {
  const perms = usePerms();
  const navigate = useNavigate();
  const quickAdd = useQuickAdd();
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const lists = useTaskLists();
  const listId = params.get('list') ?? '';
  const trash = params.get('trash') === '1';
  const [sort, setSort] = useState('');

  const [showDone, setShowDone] = useState(false);
  const [showCanceled, setShowCanceled] = useState(false);
  const [invite, setInvite] = useState(false);

  // Sem filtro por pessoa: a lista mostra as atividades de todos os responsáveis (limitadas só pela visibilidade do membro).
  // Fora de uma lista de tarefas, as atividades do dia (data no fuso do usuário) e as abertas atrasadas; os
  // outros dias ficam na Agenda.
  const today = todayIso();
  const filters = { types: listId ? 'TASK' : undefined, taskListId: listId || undefined, from: listId ? undefined : today, to: listId ? undefined : today, includeOverdue: listId ? undefined : true, sort: sort || undefined };
  const { query: q, rows: items, total, pagination } = usePagedQuery({
    queryKey: ['activities', 'workspace', filters],
    queryFn: (page, signal) => api.get<Page<Activity>>('/activities', { ...filters, ...page }, { signal }),
    enabled: !trash,
  });
  const trashQ = useInfiniteQuery({
    queryKey: ['activities', 'trash'],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Page<Activity & { purgeAt: string }>>('/activities/trash', undefined, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: () => null,
    enabled: trash,
  });
  // O passo a passo inicial só aparece sem nenhuma atividade (em qualquer data), não num dia sem atividades.
  const any = useQuery({
    queryKey: ['activities', 'workspace', 'any'],
    queryFn: ({ signal }) => api.get<Page<Activity>>('/activities', { limit: 1 }, { signal }),
    enabled: !trash && !listId,
  });
  const unfiltered = !listId;
  const empty = q.isSuccess && unfiltered && total === 0 && any.isSuccess && (any.data.total ?? any.data.items.length) === 0;
  const open = items.filter((i) => i.status === 'OPEN');
  const done = items.filter((i) => i.status === 'DONE');
  const canceled = items.filter((i) => i.status === 'CANCELED');

  const refresh = () => invalidateActivities(qc);
  const act = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onMutate: () => toast.loading('Restaurando atividade…'), onSuccess: (message, _v, id) => { toast.success(typeof message === 'string' ? message : 'Atividade atualizada.', { id }); refresh(); }, onError: (e, _v, id) => toast.error(errorMessage(e), { id }) });
  const openActivity = (id: string) => {
    const p = new URLSearchParams(params);
    p.set('activity', id);
    setParams(p);
  };

  const listLabel = trash ? 'Lixeira' : listId ? lists.data?.find((l) => l.id === listId)?.name ?? 'Lista de tarefas' : 'Atividades de hoje';
  const setList = (id: string | null, isTrash = false) => {
    const p = new URLSearchParams(params);
    p.delete('list');
    p.delete('trash');
    if (id) p.set('list', id);
    if (isTrash) p.set('trash', '1');
    setParams(p);
  };

  const creatableTypes = ACTIVITY_TYPES.filter((type) => perms.canCreateActivity(type));
  const addActivity = () => creatableTypes.length > 0 && (
    <Dropdown
      trigger={(props) => <AddButton label="Adicionar atividade" {...props} />}
      items={creatableTypes.map((type) => ({ label: ACTIVITY_TYPE_LABEL[type], onClick: () => quickAdd(type) }))}
    />
  );

  const toolbar = !empty && (
    <div className="page-toolbar-group">
      <Dropdown
        align="end"
        trigger={(tp) => (
          <IconButton variant="filter" label="Ordenação" className={toolbarIcon} {...tp}>
            <Icon name="sort" size={16} />
          </IconButton>
        )}
        items={SORTS.map((o) => ({ label: o.label, icon: sort === o.value ? <Icon name="check" size={16} /> : undefined, onClick: () => setSort(o.value) }))}
      />
    </div>
  );

  return (
    <WorkspaceOverview>
    {perms.can('admin.access') && !perms.readOnly && <Button variant="link" className="hidden" onClick={() => setInvite(true)}>Convidar colaboradores</Button>}
    <div className="min-w-0">
      <section id="workspace-activities" tabIndex={-1} aria-label="Atividades" className="min-w-0">
        {empty && !trash ? (
          <div className="flex flex-col items-center gap-4 px-4 py-10 text-center">
            <h2 className="m-0 font-heading text-[length:var(--text-xl)] font-semibold!">Comece adicionando suas atividades</h2>
            <ol className="m-0 flex max-w-[420px] flex-col gap-3 rounded-md bg-muted py-6 pr-6 pl-10 text-left text-sm font-normal text-foreground">
              <li>Clique em “Adicionar atividade” e escolha tarefa, evento, prazo ou audiência</li>
              <li>Preencha os campos</li>
              <li>Se quiser, associe a um processo ou atendimento</li>
              <li>Pronto! Sua atividade será criada e aparecerá na lista</li>
            </ol>
            {addActivity()}
            <ShadButton variant="link" asChild className="">
              <a href="/app/support" onClick={(e) => { e.preventDefault(); navigate('/app/support'); }}>
                Saiba mais sobre a Área de trabalho
              </a>
            </ShadButton>
            <div className="mt-2">
              <Button variant="link" type="button"  onClick={() => setList(null, true)} className="text-left whitespace-normal">Ver lixeira</Button>
            </div>
          </div>
        ) : (
          <>
            <div className="page-toolbar mb-4">
              <Dropdown
                trigger={(tp) => (
                  <Button variant="filter" iconRight={<Icon name="keyboard_arrow_down" size={20} />} {...tp}>
                    {listId && !trash ? `Lista de tarefas: ${listLabel}` : listLabel}
                  </Button>
                )}
                items={[
                  { label: 'Atividades de hoje', icon: !listId && !trash ? <Icon name="check" size={16} /> : undefined, onClick: () => setList(null) },
                  ...(lists.data ?? []).map((l) => ({ label: `${l.name}${l.openCount ? ` (${l.openCount})` : ''}`, icon: listId === l.id ? <Icon name="check" size={16} /> : undefined, onClick: () => setList(l.id) })),
                  { separator: true },
                  { label: 'Gerenciar listas', onClick: () => navigate(listId ? `/app/workspace/lists/${listId}` : '/app/workspace/lists') },
                  { label: 'Lixeira', icon: <Icon name="delete" size={16} />, onClick: () => setList(null, true) },
                ]}
              />
              {!trash && toolbar}

            </div>

            {trash ? (
              <TrashList items={trashQ.data?.pages.flatMap((p) => p.items) ?? []} loading={trashQ.isLoading} onRestore={(id) => act.mutate(async () => { await api.post(`/activities/${id}/restore`); return 'A atividade foi restaurada.'; })} />
            ) : q.isLoading ? (
              <Skeleton height={48} count={5} />
            ) : q.isError ? (
              <ErrorCard error={q.error} onRetry={() => q.refetch()} />
            ) : (
              <>
                {!items.length && (
                  <p className={noResultsClass}>
                    {listId ? 'Nenhuma atividade encontrada. Verifique os filtros selecionados.' : 'Nenhuma atividade para hoje nem atrasada.'}{' '}
                    {!listId && (
                      <Button variant="link" type="button" className="h-auto p-0 align-baseline" onClick={() => navigate('/app/calendar?view=week')}>
                        Ver a agenda da semana
                      </Button>
                    )}
                  </p>
                )}
                {open.length > 0 && <ActivityList plain items={open} onOpen={openActivity} />}
                {done.length > 0 && (
                  <div className="mt-4">
                    <ShadButton variant="ghost" className={doneToggle} aria-expanded={showDone} onClick={() => setShowDone((v) => !v)}>
                      <Icon name="keyboard_arrow_down" size={20} /> Concluídas ({done.length})
                    </ShadButton>
                    {showDone && <ActivityList plain items={done} onOpen={openActivity} />}
                  </div>
                )}
                {canceled.length > 0 && (
                  <div className="mt-4">
                    <ShadButton variant="ghost" className={doneToggle} aria-expanded={showCanceled} onClick={() => setShowCanceled((value) => !value)}>
                      <Icon name="keyboard_arrow_down" size={20} /> Canceladas ({canceled.length})
                    </ShadButton>
                    {showCanceled && <ActivityList plain items={canceled} onOpen={openActivity} />}
                  </div>
                )}
                <Pagination {...pagination} />
              </>
            )}
          </>
        )}
      </section>
      {invite && (
        <InviteColleaguesModal
          onClose={() => setInvite(false)}
        />
      )}
    </div>
    </WorkspaceOverview>
  );
}

function TrashList({ items, loading, onRestore }: { items: (Activity & { purgeAt: string })[]; loading: boolean; onRestore: (id: string) => void }) {
  const qc = useQueryClient();
  const perms = usePerms();
  const selection = useRecordSelection({ rows: items, rowKey: row => row.id, onComplete: () => invalidateActivities(qc), actions: perms.readOnly ? [] : [{ label: 'Restaurar atividades', run: row => api.post(`/activities/${row.id}/restore`) }] });
  if (loading) return <Skeleton height={48} count={3} />;
  return (
    <div>
      <p className="muted text-sm">
        As atividades excluídas ficam na lixeira por 30 dias e depois são removidas definitivamente.
      </p>
      {!items.length ? (
        <p className={noResultsClass}>A lixeira está vazia.</p>
      ) : (
        <>
        {selection.bar}
        {!perms.readOnly && <div className="mb-3">{selection.pageCheckbox}</div>}
        <ul className={listClass}>
          {items.map((a) => (
            <li key={a.id} className={rowClass}>
              {!perms.readOnly && <Checkbox size="lg" aria-label={`Selecionar ${a.title}`} checked={selection.selected.includes(a.id)} disabled={selection.busy} onCheckedChange={checked => selection.toggle(a, checked === true)} />}
              <Avatar name={a.title} />
              <div className={rowMainClass}>
                <span className={cn(titlePlainClass, 'font-semibold')}>{a.title}</span>
                <div className={rowMetaClass}>
                  <span>Excluída — remoção definitiva em {date(a.purgeAt)}</span>
                </div>
              </div>
              {!perms.readOnly && (
                <Button variant="link" size="sm" icon={<Icon name="restart_alt" size={14} />} aria-label={`Restaurar ${a.title}`} onClick={() => onRestore(a.id)}>
                  Restaurar
                </Button>
              )}
            </li>
          ))}
        </ul>
        </>
      )}
    </div>
  );
}
