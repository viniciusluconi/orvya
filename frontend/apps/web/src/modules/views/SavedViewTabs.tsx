import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Dropdown, Icon, IconButton, RowMenu, useConfirm, useToast, type MenuItem } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { savedViewsKey, VISIBILITY_LABEL, type SavedView, type ViewModule } from './api';
import { ColumnsMenu } from './ColumnsMenu';
import { SavedViewModal } from './SavedViewModal';
import { useListViews, type DefaultView } from './useListViews';

/**
 * Visões acima da tabela numa lista suspensa, no formato dos filtros com lista (como o "Ativos" dos Processos; desde
 * 16/12/2026, antes em abas): as padrão ("Todos", "Meus", "Sem responsável"), as visões salvas e o "+" para criar outra
 * com os filtros atuais. Com a visão alterada, "Salvar" grava os filtros nela (ou numa nova, se não for sua).
 */
export function SavedViewTabs({
  module,
  keys,
  defaults,
  pageKey,
  columns,
  inline,
  extraActions,
  primaryAction,
}: {
  /** Ação principal da página (o "+" de adicionar), sempre o primeiro botão do grupo da direita. */
  primaryAction?: ReactNode;
  /** Botões da página ao lado do "Colunas" (ex.: o "Mais ações" dos Contatos). */
  extraActions?: ReactNode;
  /** Dentro da barra da pesquisa (`display: contents`): a lista entra depois dos filtros e os botões vão para a direita. */
  inline?: boolean;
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
  const activeLabel =
    active?.name ?? defaults.find((view) => view.id === lv.activeId)?.label ?? defaults[0]?.label ?? 'Visão';
  // Opção da lista com a marca na visão aberta, como as opções do "Ativos" dos Processos.
  const choice = (id: string, label: MenuItem['label'], onClick: () => void): MenuItem => ({
    label,
    icon: <Icon name="check" className={id === lv.activeId ? undefined : 'invisible'} />,
    onClick,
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
    <div
      className={inline ? 'contents' : 'mb-3 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1'}
      data-saved-views=""
    >
      <div className={inline ? 'flex min-w-0' : 'min-w-0 flex-1'}>
        <Dropdown
          trigger={(p) => (
            <Button
              variant="outline"
              iconRight={<Icon name="angle-down" />}
              aria-label={`Visão da lista: ${activeLabel}`}
              className="max-w-full"
              {...p}
            >
              <span className="truncate">{activeLabel}</span>
            </Button>
          )}
          items={[
            ...defaults.map((view) => choice(view.id, view.label, () => lv.open(view.id, view.params))),
            ...(lv.views.length ? [{ group: 'Visões salvas' } as MenuItem] : []),
            ...lv.views.map((view) =>
              choice(
                view.id,
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <span className="truncate">{view.name}</span>
                  {view.visibility !== 'PERSONAL' && (
                    <Icon
                      name={view.visibility === 'TEAM' ? 'users' : 'building'}
                      size="sm"
                      className="text-muted-foreground"
                      aria-label={view.visibility === 'TEAM' ? `Equipe ${view.teamName ?? ''}` : 'Escritório'}
                    />
                  )}
                </span>,
                () => lv.open(view.id, view.config.params),
              ),
            ),
          ]}
        />
      </div>
      {/* Botões só com ícone (16/12/2026; antes, "Salvar visão" e "Colunas" com texto); o nome fica na dica. */}
      <div className={cn('flex shrink-0 items-center gap-1', inline && 'ml-auto')}>
        {primaryAction}
        {lv.dirty && !perms.readOnly && (
          <IconButton
            label={active?.canEdit ? 'Salvar visão' : 'Salvar como visão'}
            title={active?.canEdit ? 'Salvar visão' : 'Salvar como visão'}
            disabled={run.isPending}
            onClick={() => (active?.canEdit ? saveChanges(active) : setModal({}))}
          >
            <Icon name="check" />
          </IconButton>
        )}
        {columns && <ColumnsMenu columns={columns} />}
        {extraActions}
        {active && <RowMenu label={`Mais ações da visão ${active.name}`} items={menu} />}
        {/* Lista com "+" (16/12/2026; antes, o "+" sozinho, que se confundia com o Adicionar da página). */}
        {!perms.readOnly && (
          <IconButton label="Nova visão" title="Nova visão" onClick={() => setModal({})}>
            <Icon name="list-plus" />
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
