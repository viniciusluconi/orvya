import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Icon, IconButton, RowMenu, Tabs, useConfirm, useToast, type MenuItem } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { savedViewsKey, VISIBILITY_LABEL, type SavedView, type ViewModule } from './api';
import { ColumnsMenu } from './ColumnsMenu';
import { SavedViewModal } from './SavedViewModal';
import { useListViews, type DefaultView } from './useListViews';

/**
 * Abas de visões acima da tabela: as padrão ("Todos", "Meus", "Sem responsável"), as visões salvas e o "+" para criar
 * outra com os filtros atuais. Com a visão alterada, "Salvar" grava os filtros nela (ou numa nova, se não for sua).
 */
export function SavedViewTabs({
  module,
  keys,
  defaults,
  pageKey,
  columns,
}: {
  module: ViewModule;
  keys: string[];
  defaults: DefaultView[];
  pageKey?: string;
  /** Colunas que a visão pode esconder (menu "Colunas"); sem elas, a lista não é uma tabela. */
  columns?: { key: string; label: string }[];
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const perms = usePerms();
  const lv = useListViews({ module, keys, defaults, pageKey });
  const [modal, setModal] = useState<{ view?: SavedView } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: savedViewsKey(module) });
  const run = useMutation({
    mutationFn: ({ fn }: { fn: () => Promise<unknown>; done: string; busy: string }) => fn(),
    onMutate: ({ busy }) => toast.loading(busy),
    onSuccess: (_r, { done }, id) => {
      void refresh();
      toast.success(done, { id });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const active = lv.activeSaved;
  const ids = lv.views.map((view) => view.id);
  const move = (id: string, by: -1 | 1) => {
    const from = ids.indexOf(id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= ids.length) return;
    const next = [...ids];
    [next[from], next[to]] = [next[to], next[from]];
    // A nova ordem aparece na hora; a gravação confirma em seguida.
    qc.setQueryData<SavedView[]>(savedViewsKey(module), (old) =>
      old ? next.map((viewId) => old.find((view) => view.id === viewId)!).filter(Boolean) : old,
    );
    run.mutate({
      fn: () => api.put('/saved-views/order', { module, ids: next }),
      busy: 'Reordenando abas…',
      done: 'Ordem das abas salva.',
    });
  };
  const remove = async (view: SavedView) => {
    const ok = await confirm({
      title: 'Apagar esta visão?',
      message:
        view.visibility === 'PERSONAL'
          ? `"${view.name}" sai das suas abas. Os registros não mudam.`
          : `"${view.name}" sai das abas de quem a vê (${VISIBILITY_LABEL[view.visibility].toLowerCase()}). Os registros não mudam.`,
      confirmLabel: 'Apagar visão',
      danger: true,
    });
    if (!ok) return;
    run.mutate({
      fn: async () => {
        await api.del(`/saved-views/${view.id}`);
        lv.open('all', defaults[0].params);
      },
      busy: 'Apagando visão…',
      done: 'Visão apagada.',
    });
  };
  const duplicate = (view: SavedView) =>
    run.mutate({
      fn: async () => {
        const copy = await api.post<SavedView>(`/saved-views/${view.id}/duplicate`);
        lv.open(copy.id, copy.config.params);
      },
      busy: 'Duplicando visão…',
      done: 'Visão duplicada.',
    });
  const saveChanges = (view: SavedView) =>
    run.mutate({
      fn: () => api.put(`/saved-views/${view.id}`, { config: { params: lv.current } }),
      busy: 'Salvando visão…',
      done: 'Visão salva.',
    });
  const index = active ? ids.indexOf(active.id) : -1;
  const menu: MenuItem[] = active
    ? [
        {
          label: 'Renomear',
          icon: <Icon name="edit" />,
          onClick: () => setModal({ view: active }),
          hidden: !active.canEdit || perms.readOnly,
        },
        {
          label: 'Duplicar',
          icon: <Icon name="copy" />,
          onClick: () => duplicate(active),
          hidden: perms.readOnly,
        },
        {
          label: 'Mover para a esquerda',
          icon: <Icon name="arrow-left" />,
          onClick: () => move(active.id, -1),
          disabled: index <= 0,
        },
        {
          label: 'Mover para a direita',
          icon: <Icon name="arrow-right" />,
          onClick: () => move(active.id, 1),
          disabled: index < 0 || index >= ids.length - 1,
        },
        { separator: true, hidden: !active.canDelete || perms.readOnly },
        {
          label: 'Apagar',
          icon: <Icon name="trash-alt" />,
          danger: true,
          onClick: () => void remove(active),
          hidden: !active.canDelete || perms.readOnly,
        },
      ]
    : [];
  return (
    <div className="mb-3 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" data-saved-views="">
      <div className="min-w-0 flex-1">
        <Tabs
          ariaLabel="Visões da lista"
          value={lv.activeId}
          onChange={(id) => {
            const saved = lv.views.find((view) => view.id === id);
            lv.open(id, saved ? saved.config.params : (defaults.find((d) => d.id === id)?.params ?? {}));
          }}
          items={[
            ...defaults.map((view) => ({ key: view.id as string, label: view.label })),
            ...lv.views.map((view) => ({
              key: view.id,
              label: view.name,
              icon:
                view.visibility === 'PERSONAL' ? undefined : (
                  <Icon
                    name={view.visibility === 'TEAM' ? 'users' : 'building'}
                    size="sm"
                    aria-label={view.visibility === 'TEAM' ? `Equipe ${view.teamName ?? ''}` : 'Escritório'}
                  />
                ),
            })),
          ]}
        />
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {lv.dirty && !perms.readOnly && (
          <Button
            variant="ghost"
            size="sm"
            icon={<Icon name="check" />}
            disabled={run.isPending}
            onClick={() => (active?.canEdit ? saveChanges(active) : setModal({}))}
          >
            {active?.canEdit ? 'Salvar visão' : 'Salvar como visão'}
          </Button>
        )}
        {columns && <ColumnsMenu columns={columns} />}
        {active && <RowMenu label={`Mais ações da visão ${active.name}`} items={menu} />}
        {!perms.readOnly && (
          <IconButton label="Nova visão" onClick={() => setModal({})}>
            <Icon name="plus" />
          </IconButton>
        )}
      </div>
      {modal && (
        <SavedViewModal
          module={module}
          view={modal.view}
          params={lv.current}
          onClose={() => setModal(null)}
          onSaved={(saved) => {
            setModal(null);
            if (!modal.view) lv.open(saved.id, saved.config.params);
          }}
        />
      )}
    </div>
  );
}
