import { plural } from '@/lib/format';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import {
  BulkBar,
  Checkbox,
  Table,
  useConfirm,
  useContextMenu,
  useToast,
  type MenuItem,
  type TableProps,
} from '@orvya/ui';
import { errorMessage } from '@/lib/api';
import { runBulkItems } from '@/lib/bulkSelection';

/** Somente operações já disponíveis na tela, com os mesmos limites de permissão e estado. */
export interface RecordBulkAction<T> {
  label: string;
  /** Rótulo no menu do botão direito, que age num registro só (ex.: "Excluir equipe"). */
  one?: string;
  run: (row: T) => Promise<unknown>;
  /** Pede o que falta antes de aplicar (data, motivo…), com os registros escolhidos; `null` cancela a ação. */
  prepare?: (rows: T[]) => Promise<((row: T) => Promise<unknown>) | null>;
  when?: (row: T) => boolean;
  danger?: boolean;
  /** O `prepare` já confirma (um modal com o motivo, por exemplo): sem a confirmação genérica antes dele. */
  confirmInPrepare?: boolean;
  operationKey?: (row: T) => string;
  concurrency?: number;
  confirmation?: string;
}

export function useRecordSelection<T>({
  rows,
  rowKey,
  actions,
  scope,
  onComplete,
  loadAll,
  total,
  disabled,
}: {
  rows: T[];
  rowKey: (row: T) => string;
  actions: RecordBulkAction<T>[];
  scope?: unknown;
  onComplete?: () => unknown;
  loadAll?: (signal: AbortSignal) => Promise<T[]>;
  total?: number;
  disabled?: boolean;
}) {
  const scopeKey = JSON.stringify(scope ?? null);
  const [selection, setSelection] = useState<{ scope: string; rows: Map<string, T> }>(() => ({
    scope: scopeKey,
    rows: new Map(),
  }));
  useEffect(() => {
    setSelection((previous) =>
      previous.scope === scopeKey ? previous : { scope: scopeKey, rows: new Map() },
    );
  }, [scopeKey]);
  const selectedRows = selection.scope === scopeKey ? selection.rows : new Map<string, T>();
  const selected = [...selectedRows.keys()];
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const mounted = useRef(true);
  const allRequest = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      allRequest.current?.abort();
    },
    [scopeKey],
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const toast = useToast();
  const confirm = useConfirm();
  const eligible = (row: T) => !disabled && actions.some((action) => !action.when || action.when(row));
  const page = rows.filter(eligible);
  const change = (ids: string[]) => {
    if (lock.current || disabled) return;
    const available = new Map([...selectedRows, ...rows.map((row) => [rowKey(row), row] as const)]);
    setSelection({
      scope: scopeKey,
      rows: new Map(
        ids.flatMap((id) => {
          const row = available.get(id);
          return row && eligible(row) ? [[id, row] as const] : [];
        }),
      ),
    });
  };
  const toggle = (row: T, checked: boolean) =>
    change(checked ? [...new Set([...selected, rowKey(row)])] : selected.filter((id) => id !== rowKey(row)));
  const togglePage = (checked: boolean) => {
    const ids = new Set(selected);
    page.forEach((row) => (checked ? ids.add(rowKey(row)) : ids.delete(rowKey(row))));
    change([...ids]);
  };
  /** Aplica aos selecionados ou, pelo botão direito, só ao registro `only`, sem mexer no resto da seleção. */
  const run = async (action: RecordBulkAction<T>, only?: T) => {
    if (lock.current || disabled) return;
    lock.current = true;
    if (mounted.current) setBusy(true);
    try {
      // Linhas da página atual prevalecem sobre snapshots de páginas anteriores.
      const current = new Map([...selectedRows, ...rows.map((row) => [rowKey(row), row] as const)]);
      const label = (only && action.one) || action.label;
      const chosen = (only ? [only] : selected.map((id) => current.get(id)!)).filter(
        (row) => !action.when || action.when(row),
      );
      if (!chosen.length) return;
      if (
        (action.danger || action.confirmation) &&
        !action.confirmInPrepare &&
        !(await confirm({
          title: only ? `${label}?` : `${label}: ${plural(chosen.length, 'registro', 'registros')}?`,
          message:
            action.confirmation ??
            `A ação será aplicada somente ${only ? 'a este registro' : 'aos registros selecionados'}. Esta operação não pode ser desfeita.`,
          danger: action.danger,
          confirmLabel: label,
        }))
      )
        return;
      const execute = action.prepare ? await action.prepare(chosen) : action.run;
      if (!execute) return;
      const notice = toast.loading(only ? `${label}…` : `${label}… 0 de ${chosen.length}`);
      const keyOf = action.operationKey ?? rowKey;
      const byId = new Map(chosen.map((row) => [keyOf(row), row]));
      const operations = await runBulkItems(
        [...byId.keys()],
        (id) => execute(byId.get(id)!),
        (done, total) => {
          if (!only) toast.loading(`${label}… ${done} de ${total}`, { id: notice });
        },
        action.concurrency,
      );
      const result = {
        succeeded: chosen.filter((row) => operations.succeeded.includes(keyOf(row))).map(rowKey),
        failed: operations.failed.flatMap((failure) =>
          chosen
            .filter((row) => keyOf(row) === failure.id)
            .map((row) => ({ id: rowKey(row), error: failure.error })),
        ),
      };
      const success = new Set(result.succeeded);
      if (mounted.current)
        setSelection((previous) => ({
          ...previous,
          rows: new Map([...previous.rows].filter(([id]) => !success.has(id))),
        }));
      const skipped = only ? 0 : selected.length - chosen.length;
      const description = [
        skipped
          ? `${plural(skipped, 'registro não se aplica a esta ação e continua selecionado', 'registros não se aplicam a esta ação e continuam selecionados')}.`
          : '',
        result.failed.length
          ? `${errorMessage(result.failed[0].error)}${only ? '' : ' Os registros com falha continuam selecionados.'}`
          : '',
      ]
        .filter(Boolean)
        .join(' ');
      const message = only
        ? `${label}: ${result.failed.length ? 'não foi possível concluir' : 'concluído'}.`
        : `${result.succeeded.length} de ${plural(chosen.length, 'registro processado', 'registros processados')}.`;
      if (result.failed.length)
        (result.succeeded.length ? toast.warning : toast.error)(message, { id: notice, description });
      else toast.success(message, { id: notice, description });
      try {
        await onComplete?.();
      } catch (error) {
        toast.error(errorMessage(error));
      }
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const selectAll = async () => {
    if (!loadAll || lock.current || disabled) return;
    lock.current = true;
    setBusy(true);
    const controller = new AbortController();
    allRequest.current = controller;
    const notice = toast.loading('Selecionando todos os resultados…');
    try {
      const all = await loadAll(controller.signal);
      if (!controller.signal.aborted && mounted.current) {
        const records = new Map(all.filter(eligible).map((row) => [rowKey(row), row]));
        setSelection({ scope: scopeKey, rows: records });
        toast.success(`${plural(records.size, 'registro selecionado', 'registros selecionados')}.`, {
          id: notice,
        });
      } else toast.dismiss(notice);
    } catch (error) {
      if (controller.signal.aborted) toast.dismiss(notice);
      else toast.error(errorMessage(error), { id: notice });
    } finally {
      allRequest.current = null;
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  /** Ações que cabem no registro, para o menu do botão direito; as que excluem ou cancelam ficam por último. */
  const menuItems = (row: T): MenuItem[] => {
    if (busy || !eligible(row)) return [];
    const fits = actions.filter((action) => !action.when || action.when(row));
    const item = (action: RecordBulkAction<T>): MenuItem => ({
      label: action.one ?? action.label,
      danger: action.danger,
      onClick: () => {
        void run(action, row);
      },
    });
    return [
      ...fits.filter((action) => !action.danger).map(item),
      { separator: true },
      ...fits.filter((action) => action.danger).map(item),
    ];
  };
  const context = useContextMenu();
  /** Nas listas fora da `Table`: propriedades da linha para o menu do botão direito. */
  const rowProps = (row: T) => ({
    'data-menu-open': context.openKey === rowKey(row) || undefined,
    onContextMenu: (event: MouseEvent<HTMLElement>) => context.open(event, rowKey(row), () => menuItems(row)),
  });
  const bar = (
    <>
      {context.menu}
      <BulkBar
        count={selected.length}
        total={total}
        onSelectAll={
          loadAll
            ? () => {
                void selectAll();
              }
            : undefined
        }
        disabled={busy}
        onClear={() => change([])}
        actions={actions.map((action) => ({
          label: action.label,
          danger: action.danger,
          disabled: busy || ![...selectedRows.values()].some((row) => !action.when || action.when(row)),
          onClick: () => {
            void run(action);
          },
        }))}
      />
    </>
  );
  const pageCheckbox = (
    <Checkbox
      label="Selecionar todos desta página"
      checked={page.length > 0 && page.every((row) => selectedRows.has(rowKey(row)))}
      indeterminate={
        page.some((row) => selectedRows.has(rowKey(row))) &&
        !page.every((row) => selectedRows.has(rowKey(row)))
      }
      disabled={busy || !page.length}
      onCheckedChange={(checked) => togglePage(checked === true)}
    />
  );
  return { selected, change, toggle, togglePage, busy, eligible, bar, pageCheckbox, menuItems, rowProps };
}

/** Uma única barra e seleção preservada entre páginas; mudança de filtros descarta a seleção. */
export function BulkTable<T>({
  bulkActions,
  selectionScope,
  onBulkComplete,
  loadAll,
  ...props
}: TableProps<T> & {
  bulkActions?: RecordBulkAction<T>[];
  selectionScope?: unknown;
  onBulkComplete?: () => unknown;
  loadAll?: (signal: AbortSignal) => Promise<T[]>;
}) {
  const selection = useRecordSelection({
    rows: props.rows,
    rowKey: props.rowKey,
    actions: bulkActions ?? [],
    scope: selectionScope,
    onComplete: onBulkComplete,
    loadAll,
    total: props.selectionTotal,
    disabled: props.loading,
  });
  if (!bulkActions?.length) return <Table {...props} />;
  return (
    <>
      {selection.bar}
      <div className="mb-3 hidden max-lg:block">{selection.pageCheckbox}</div>
      <Table
        {...props}
        selectable
        selected={selection.selected}
        onSelectedChange={selection.change}
        selectingAllResults={selection.busy}
        isRowSelectable={selection.eligible}
        contextMenu={selection.menuItems}
      />
    </>
  );
}
