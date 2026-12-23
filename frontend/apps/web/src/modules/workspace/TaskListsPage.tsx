import { useRecordSelection } from '@/components/BulkTable';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AddButton } from '@/components/AddButton';
import { ErrorCard } from '@/components/ErrorCard';
import {
  Checkbox,
  Icon,
  Badge,
  Button,
  Card,
  Field,
  rowActionsClass,
  RowActionButton,
  Modal,
  ModalActions,
  PageHeader,
  Skeleton,
  TextInput,
  useConfirm,
  useToast,
} from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useTaskLists, type TaskList } from '@/modules/activities/api';
import { cn } from '@orvya/ui/lib/utils';
import { listClass, rowClass, rowFocusClass, rowMainClass, rowMetaClass, titlePlainClass } from './classes';
import { NewQueueModal, useCanCreateQueue } from './TeamQueues';

/** Gerenciar listas de tarefas (renomear, ordenar, excluir; lista padrão protegida). */
export default function TaskListsPage() {
  const { id: focusId } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const lists = useTaskLists();
  const [adding, setAdding] = useState(false);
  const [addingQueue, setAddingQueue] = useState(false);
  const canCreateQueue = useCanCreateQueue();
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['task-lists'] });
  // Com `loading`, o mesmo aviso vai do "processando" ao resultado; a reordenação é instantânea e só avisa o desfecho.
  const action = useMutation({
    mutationFn: ({ fn }: { fn: () => Promise<unknown>; message: string; loading?: string }) => fn(),
    onMutate: ({ loading }) => (loading ? toast.loading(loading) : undefined),
    onSuccess: (_result, { message }, id) => {
      toast.success(message, { id });
      refresh();
    },
    onError: (error, _v, id) => toast.error(errorMessage(error), { id }),
  });
  const run = (fn: () => Promise<unknown>, message = 'Lista atualizada.', loading?: string) => {
    if (!action.isPending) action.mutate({ fn, message, loading });
  };
  const data = lists.data ?? [];
  const selection = useRecordSelection({
    rows: data,
    rowKey: (row) => row.id,
    onComplete: refresh,
    actions: [
      {
        label: 'Excluir listas',
        one: 'Excluir lista',
        danger: true,
        when: (row) => !row.isDefault,
        confirmation: 'As tarefas das listas selecionadas serão movidas para a lista padrão.',
        run: (row) => api.del(`/task-lists/${row.id}`),
      },
    ],
  });
  const custom = data.filter((l) => !l.isDefault);
  const move = (l: TaskList, dir: -1 | 1) => {
    const idx = custom.findIndex((x) => x.id === l.id);
    const next = [...custom];
    const [it] = next.splice(idx, 1);
    next.splice(Math.max(0, Math.min(next.length, idx + dir)), 0, it);
    run(
      () => api.patch('/task-lists/reorder', { ids: next.map((x) => x.id) }),
      'Ordem das listas atualizada.',
    );
  };
  return (
    <div className="page-form">
      <PageHeader
        title="Gerenciar listas"
        actions={
          <>
            <AddButton label="Adicionar lista" onClick={() => setAdding(true)} />
            {canCreateQueue && (
              <Button variant="outline" icon={<Icon name="users" />} onClick={() => setAddingQueue(true)}>
                Nova fila da equipe
              </Button>
            )}
          </>
        }
      />
      <Card>
        {lists.isError ? (
          <ErrorCard error={lists.error} onRetry={() => lists.refetch()} />
        ) : lists.isLoading ? (
          <Skeleton height={44} count={3} />
        ) : (
          <>
            {selection.bar}
            <div className="mb-3">{selection.pageCheckbox}</div>
            <ul className={listClass}>
              {data.map((l) => (
                <li
                  key={l.id}
                  className={cn(rowClass, focusId === l.id && rowFocusClass)}
                  {...selection.rowProps(l)}
                >
                  <Checkbox
                    aria-label={`Selecionar ${l.name}`}
                    checked={selection.selected.includes(l.id)}
                    disabled={selection.busy || l.isDefault || l.canManage === false}
                    onCheckedChange={(checked) => selection.toggle(l, checked === true)}
                  />
                  <div className={rowMainClass}>
                    {editing?.id === l.id ? (
                      <div className="row">
                        <Field label="Nome da lista" error={editError}>
                          <TextInput
                            aria-label="Nome da lista"
                            maxLength={60}
                            value={editing.name}
                            invalid={!!editError}
                            onChange={(e) => {
                              setEditError(null);
                              setEditing({ ...editing, name: e.target.value });
                            }}
                            onKeyDown={(event) => {
                              if (event.key === 'Escape') {
                                event.preventDefault();
                                setEditing(null);
                              }
                              if (event.key === 'Enter') {
                                event.preventDefault();
                                event.currentTarget
                                  .closest('li')
                                  ?.querySelector<HTMLButtonElement>('[aria-label="Salvar"]')
                                  ?.click();
                              }
                            }}
                          />
                        </Field>
                        <div className="list-actions">
                          <RowActionButton
                            label="Salvar"
                            disabled={action.isPending}
                            variant="ghost"
                            onClick={() =>
                              editing.name.trim() &&
                              run(
                                async () => {
                                  await api.put(`/task-lists/${l.id}`, { name: editing.name.trim() });
                                  setEditing(null);
                                },
                                'Lista renomeada.',
                                'Renomeando lista…',
                              )
                            }
                            size="icon-sm"
                          >
                            <Icon name="check" />
                          </RowActionButton>
                          <RowActionButton
                            label="Cancelar"
                            variant="ghost"
                            onClick={() => setEditing(null)}
                            size="icon-sm"
                          >
                            <Icon name="times" />
                          </RowActionButton>
                        </div>
                      </div>
                    ) : (
                      <span className={titlePlainClass}>
                        {l.name} {l.isDefault && <Badge>Padrão</Badge>}{' '}
                        {l.isQueue && <Badge tone="info">Fila · {l.teamName ?? 'equipe'}</Badge>}
                      </span>
                    )}
                    <div className={rowMetaClass}>
                      <span>
                        {l.openCount === 1 ? '1 tarefa a concluir' : `${l.openCount} tarefas a concluir`}
                        {l.isQueue && ` · ${l.unassignedCount ?? 0} sem responsável`}
                      </span>
                      <Link to={`/app/workspace?list=${l.id}`}>Abrir</Link>
                    </div>
                  </div>
                  <div
                    className={cn(
                      rowActionsClass,
                      'ml-auto flex shrink-0 flex-wrap items-center justify-end gap-0 [--list-action-compact:var(--space-2)]',
                    )}
                  >
                    {!l.isDefault && !l.isQueue && (
                      <>
                        <RowActionButton
                          label="Mover para cima"
                          variant="ghost"
                          disabled={action.isPending || custom[0]?.id === l.id}
                          onClick={() => move(l, -1)}
                          size="icon-sm"
                        >
                          <Icon name="arrow-up" />
                        </RowActionButton>
                        <RowActionButton
                          label="Mover para baixo"
                          variant="ghost"
                          disabled={action.isPending || custom[custom.length - 1]?.id === l.id}
                          onClick={() => move(l, 1)}
                          size="icon-sm"
                        >
                          <Icon name="arrow-down" />
                        </RowActionButton>
                      </>
                    )}
                    <RowActionButton
                      disabled={action.isPending || l.canManage === false}
                      label="Renomear"
                      variant="ghost"
                      onClick={() => setEditing({ id: l.id, name: l.name })}
                      size="icon-sm"
                    >
                      <Icon name="edit" />
                    </RowActionButton>
                    {!l.isDefault && l.canManage !== false && (
                      <RowActionButton
                        label="Excluir lista"
                        disabled={action.isPending}
                        variant="ghost"
                        onClick={async () => {
                          const ok = await confirm({
                            title: `Excluir a lista "${l.name}"?`,
                            message: 'As tarefas desta lista serão movidas para a lista padrão.',
                            confirmLabel: 'Excluir mesmo assim',
                            danger: true,
                          });
                          if (ok)
                            run(() => api.del(`/task-lists/${l.id}`), 'Lista excluída.', 'Excluindo lista…');
                        }}
                        size="icon-sm"
                      >
                        <Icon name="trash-alt" />
                      </RowActionButton>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
      {adding && <NewTaskListModal onClose={() => setAdding(false)} onSaved={refresh} />}
      {addingQueue && <NewQueueModal onClose={() => setAddingQueue(false)} />}
    </div>
  );
}

/** Nova lista de tarefas: só o nome, no mesmo modal dos demais cadastros. */
function NewTaskListModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (value: string) => api.post('/task-lists', { name: value }),
    onMutate: () => toast.loading('Adicionando lista…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Lista adicionada.', { id });
      onSaved();
      editor.commit();
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const editor = useEditorGuard({ name }, save.isPending);
  const requestClose = () => editor.close(onClose);
  const submit = () => {
    if (save.isPending) return;
    if (!name.trim()) return setError('Obrigatório');
    setError(null);
    save.mutate(name.trim());
  };
  return (
    <Modal
      dividers={false}
      open
      size="narrow"
      onClose={requestClose}
      title="Adicionar lista"
      footer={
        <ModalActions
          onCancel={requestClose}
          cancelDisabled={save.isPending}
          confirmLabel="Salvar"
          onConfirm={submit}
          loading={save.isPending}
        />
      }
    >
      <Field label="Nome" required error={error} htmlFor="tl-name">
        <TextInput
          id="tl-name"
          maxLength={60}
          value={name}
          invalid={!!error}
          disabled={save.isPending}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submit();
            }
          }}
        />
      </Field>
    </Modal>
  );
}
