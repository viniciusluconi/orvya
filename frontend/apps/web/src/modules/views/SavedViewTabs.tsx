import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Icon, IconButton, RowMenu, useConfirm, useToast, type IconName, type MenuItem } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { savedViewsKey, VISIBILITY_LABEL, type SavedView, type ViewModule, type ViewVisibility } from './api';
import { ColumnsMenu } from './ColumnsMenu';
import { SavedViewModal } from './SavedViewModal';
import { useListViews, type DefaultView } from './useListViews';

/**
 * Ícone de cada aba (22/12/2026; antes, o de tabela em todas): "Todos" leva o do assunto da lista, "Meus" a pessoa
 * marcada e "Sem responsável" a pessoa com o x. Nas visões salvas, o ícone diz quem a vê: só a pessoa (os filtros
 * dela), a equipe ou o escritório.
 */
const ALL_ICON: Record<ViewModule, IconName> = {
  CONTACTS: 'address-book',
  MATTERS: 'folder',
  CONSULTATIONS: 'user-calendar',
  TASKS: 'tasks',
  CHARGES: 'hand-holding-usd',
};
const VISIBILITY_ICON: Record<ViewVisibility, IconName> = {
  PERSONAL: 'filter',
  TEAM: 'users',
  OFFICE: 'building',
};
const defaultIcon = (module: ViewModule, id: DefaultView['id']): IconName =>
  id === 'mine' ? 'user-check' : id === 'unassigned' ? 'user-slash' : ALL_ICON[module];

/**
 * Visões da lista em abas, como as do HubSpot (17/12/2026; de 16/12 a 17/12, numa lista suspensa): as padrão ("Todos os
 * contatos", "Meus contatos"…), as visões salvas e o "+" para criar outra com os filtros atuais, numa linha logo abaixo do
 * cabeçalho da página. Com a visão alterada, "Salvar" grava os filtros nela (ou numa nova, se não for sua).
 *
 * `inline` (na barra da pesquisa): as abas vão para o lugar delas abaixo do cabeçalho (`page-header-views`), a ação
 * principal e o ⋮ da página (`extraActions`) para as ações do cabeçalho (`page-header-actions`), por portal, e na barra fica
 * só o "Colunas", à direita. Sem o cabeçalho na página, tudo fica no lugar.
 *
 * `title` (Início, 23/12/2026): o título da lista na mesma linha, à esquerda, com as abas e o "+" à direita; em lugar
 * estreito, as abas descem para a linha de baixo.
 */
export function SavedViewTabs({
  module,
  keys,
  defaults,
  pageKey,
  columns,
  inline,
  title,
  extraActions,
  primaryAction,
}: {
  /** Ação principal da página (o "+" de adicionar), sempre o primeiro botão do grupo da direita. */
  primaryAction?: ReactNode;
  /** Botões da página ao lado do "Colunas" (ex.: o "Mais ações" dos Contatos). */
  extraActions?: ReactNode;
  /** Dentro da barra da pesquisa (`display: contents`): a lista entra depois dos filtros e os botões vão para a direita. */
  inline?: boolean;
  /** Título da lista, à esquerda das abas; só fora da barra da pesquisa. */
  title?: string;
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
  // Aba de cada visão, com o ícone dela e o traço embaixo na aberta.
  const tab = (id: string, icon: ReactNode, label: ReactNode, onClick: () => void) => (
    <button
      key={id}
      type="button"
      role="tab"
      aria-selected={id === lv.activeId}
      className="orvya-tab"
      onClick={onClick}
    >
      {icon}
      {label}
    </button>
  );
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
  // Lugares no cabeçalho da página (PageHeader) para as abas e para as ações da página, achados depois de montar.
  const anchor = useRef<HTMLSpanElement>(null);
  const [slots, setSlots] = useState<{ actions: Element | null; views: Element | null }>({
    actions: null,
    views: null,
  });
  useLayoutEffect(() => {
    if (!inline) return;
    const page = anchor.current?.closest('[data-page-content]') ?? document;
    setSlots({
      actions: page.querySelector('[data-slot=page-header] [data-slot=page-header-actions]'),
      views: page.querySelector('[data-slot=page-header-views]'),
    });
  }, [inline]);
  const tabs = (
    <>
      <div role="tablist" aria-label="Visões da lista" className="saved-view-tabs-list">
        {defaults.map((view) =>
          tab(view.id, <Icon name={defaultIcon(module, view.id)} size="sm" aria-hidden />, view.label, () =>
            lv.open(view.id, view.params),
          ),
        )}
        {lv.views.map((view) =>
          tab(
            view.id,
            view.visibility === 'PERSONAL' ? (
              <Icon name={VISIBILITY_ICON.PERSONAL} size="sm" aria-hidden />
            ) : (
              <Icon
                name={VISIBILITY_ICON[view.visibility]}
                size="sm"
                aria-label={view.visibility === 'TEAM' ? `Equipe ${view.teamName ?? ''}` : 'Escritório'}
              />
            ),
            <span className="truncate">{view.name}</span>,
            () => lv.open(view.id, view.config.params),
          ),
        )}
      </div>
      {lv.dirty && !perms.readOnly && (
        <IconButton
          variant="ghost"
          size="icon-xs"
          className="no-fill"
          label={active?.canEdit ? 'Salvar visão' : 'Salvar como visão'}
          disabled={run.isPending}
          onClick={() => (active?.canEdit ? saveChanges(active) : setModal({}))}
        >
          <Icon name="check" />
        </IconButton>
      )}
      {active && <RowMenu label={`Mais ações da visão ${active.name}`} items={menu} />}
      {!perms.readOnly && (
        <IconButton variant="ghost" size="icon-xs" className="no-fill" label="Nova visão" onClick={() => setModal({})}>
          <Icon name="plus" />
        </IconButton>
      )}
    </>
  );
  const tabRow = (
    <div
      className={cn('orvya-tab-bar saved-view-tabs', title && 'saved-view-tabs-titled')}
      data-saved-views=""
    >
      {title ? (
        <>
          <h2 className="saved-view-tabs-title">{title}</h2>
          <div className="saved-view-tabs-group">{tabs}</div>
        </>
      ) : (
        tabs
      )}
    </div>
  );
  const pageActions = (extraActions || primaryAction) && (
    <>
      {extraActions}
      {primaryAction}
    </>
  );
  const modalView = modal && (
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
  );
  if (!inline)
    return (
      <div className="mb-3 flex min-w-0 flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">{tabRow}</div>
        {(pageActions || columns) && (
          <div className="flex shrink-0 items-center gap-2">
            {pageActions}
            {columns && <ColumnsMenu columns={columns} />}
          </div>
        )}
        {modalView}
      </div>
    );
  return (
    <>
      <span ref={anchor} hidden />
      {slots.views && createPortal(tabRow, slots.views)}
      {slots.actions && pageActions && createPortal(pageActions, slots.actions)}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {!slots.views && tabRow}
        {!slots.actions && pageActions}
        {columns && <ColumnsMenu columns={columns} />}
      </div>
      {modalView}
    </>
  );
}
