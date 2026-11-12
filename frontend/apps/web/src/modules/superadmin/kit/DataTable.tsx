import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, EllipsisVertical } from '@orvya/ui/icons';
import { Checkbox, Dropdown, Skeleton, type MenuItem } from '@orvya/ui';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@orvya/ui/shadcn/table';
import { cn } from '@orvya/ui/lib/utils';
import { ErrorCard } from '@/components/ErrorCard';
import { AdminEmpty } from './EmptyState';

export type SortDir = 'asc' | 'desc';
export interface SortState { key: string; dir: SortDir }

export interface DataColumn<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  /** Chave de ordenação aceita pela API (`sort=chave:dir`); sem ela a coluna não ordena. */
  sortKey?: string;
  align?: 'left' | 'right';
  className?: string;
  /** Esconde a coluna abaixo desta largura (as essenciais ficam sempre). */
  hideBelow?: 'md' | 'lg' | 'xl';
}

const HIDE: Record<NonNullable<DataColumn<unknown>['hideBelow']>, string> = { md: 'max-md:hidden', lg: 'max-lg:hidden', xl: 'max-xl:hidden' };
const TH = 'h-auto px-4 py-3 text-left text-[13px] font-semibold normal-case text-foreground first:pl-4 last:pr-4';
const TD = 'px-4 py-2.5 text-sm whitespace-normal first:pl-4 last:pr-4';

/** Cabeçalho ordenável: ⇅ sem ordenação; ↑ (crescente) ou ↓ (decrescente) na coluna atual. */
export function SortHeader({ label, dir, onSort, align }: { label: string; dir: SortDir | null; onSort: () => void; align?: 'left' | 'right' }) {
  const Icon = dir === 'asc' ? ArrowUp : dir === 'desc' ? ArrowDown : ArrowUpDown;
  return (
    <button type="button" onClick={onSort} className={cn('inline-flex items-center gap-1 font-semibold', align === 'right' && 'flex-row-reverse')}>
      {label}
      <Icon size={14} aria-hidden className={dir ? undefined : 'text-muted-foreground'} />
      <span className="sr-only">{dir === 'asc' ? ', ordem crescente' : dir === 'desc' ? ', ordem decrescente' : ', clique para ordenar'}</span>
    </button>
  );
}

export interface DataTableProps<T> {
  caption: string;
  columns: DataColumn<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  loading?: boolean;
  /** Erro do carregamento: a tabela dá lugar ao aviso com "Tentar novamente". */
  error?: unknown;
  onRetry?: () => void;
  /** Recarregando com a página anterior visível. */
  refreshing?: boolean;
  sort?: SortState | null;
  onSort?: (sort: SortState) => void;
  /** Seleção para ações em lote (ids da página atual). */
  selection?: { selected: string[]; onChange: (ids: string[]) => void; isSelectable?: (row: T) => boolean; rowLabel: (row: T) => string };
  /** Menu ⋮ da linha. */
  rowMenu?: (row: T) => MenuItem[];
  /** Ações próprias da linha (botões), no lugar do menu. */
  rowActions?: (row: T) => ReactNode;
  /** Linha inteira clicável (Enter e Espaço também abrem); links e botões da linha continuam independentes. */
  onRowClick?: (row: T) => void;
  rowLabel?: (row: T) => string;
  rowMenuLabel?: (row: T) => string;
  /** Linha esmaecida (ex.: excluída). */
  muted?: (row: T) => boolean;
  empty: { title: string; description?: string; action?: ReactNode; icon?: ReactNode };
}

/**
 * Tabela das listagens, sem moldura: cabeçalho simples, linhas com divisória e destaque no hover, rolagem horizontal
 * quando não cabe, carregamento, erro e estado vazio próprios.
 */
export function DataTable<T>({ caption, columns, rows, rowKey, loading, error, onRetry, refreshing, sort, onSort, selection, rowMenu, rowMenuLabel, rowActions, onRowClick, rowLabel, muted, empty }: DataTableProps<T>) {
  if (error && !rows) return <div className="mt-4"><ErrorCard error={error} onRetry={onRetry} /></div>;
  const list = rows ?? [];
  const selectable = selection ? list.filter((row) => !selection.isSelectable || selection.isSelectable(row)).map(rowKey) : [];
  const chosen = new Set(selection?.selected ?? []);
  const allChecked = selectable.length > 0 && selectable.every((id) => chosen.has(id));
  const someChecked = !allChecked && selectable.some((id) => chosen.has(id));
  const trailing = !!rowMenu || !!rowActions;
  const span = columns.length + (selection ? 1 : 0) + (trailing ? 1 : 0);
  if (!loading && rows && list.length === 0) return <AdminEmpty title={empty.title} description={empty.description} icon={empty.icon}>{empty.action}</AdminEmpty>;
  return (
    <div
      role="region"
      aria-label={caption}
      tabIndex={0}
      aria-busy={loading || refreshing || undefined}
      className={cn('mt-4 min-w-0 overflow-x-auto transition-opacity [&>[data-slot=table-container]]:overflow-visible', refreshing && 'opacity-60')}
    >
      <Table className="border-collapse">
        <TableCaption className="sr-only">{caption}</TableCaption>
        <TableHeader>
          <TableRow className="hover:bg-transparent focus-within:bg-transparent has-aria-expanded:bg-transparent">
            {selection && (
              <TableHead className={cn(TH, 'w-10')}>
                <Checkbox
                  aria-label="Selecionar todos desta página"
                  checked={allChecked}
                  indeterminate={someChecked}
                  disabled={loading || selectable.length === 0}
                  onCheckedChange={(checked) => {
                    const next = new Set(selection.selected);
                    selectable.forEach((id) => (checked === true ? next.add(id) : next.delete(id)));
                    selection.onChange([...next]);
                  }}
                />
              </TableHead>
            )}
            {columns.map((column) => {
              const dir = sort && column.sortKey && sort.key === column.sortKey ? sort.dir : null;
              return (
                <TableHead
                  key={column.key}
                  scope="col"
                  aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : undefined}
                  className={cn(TH, column.align === 'right' && 'text-right', column.hideBelow && HIDE[column.hideBelow], column.className)}
                >
                  {column.sortKey && onSort ? (
                    <SortHeader
                      label={column.header}
                      dir={dir}
                      align={column.align}
                      onSort={() => onSort({ key: column.sortKey!, dir: dir === 'asc' ? 'desc' : 'asc' })}
                    />
                  ) : column.header}
                </TableHead>
              );
            })}
            {trailing && <TableHead className={cn(TH, rowMenu ? 'w-12' : undefined)}><span className="sr-only">Ações</span></TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading && !rows
            ? Array.from({ length: 6 }, (_, index) => (
                <TableRow key={index} className="hover:bg-transparent">
                  <TableCell colSpan={span} className={TD}><Skeleton height={18} /></TableCell>
                </TableRow>
              ))
            : list.map((row) => {
                const id = rowKey(row);
                const selected = chosen.has(id);
                return (
                  <TableRow
                    key={id}
                    data-state={selected ? 'selected' : undefined}
                    className={cn(muted?.(row) && 'opacity-60', onRowClick && 'cursor-pointer')}
                    tabIndex={onRowClick ? 0 : undefined}
                    aria-label={onRowClick && rowLabel ? rowLabel(row) : undefined}
                    onClick={onRowClick ? (event) => {
                      if ((event.target as Element).closest('a, button, input, select, textarea, label, [role="button"], [role="checkbox"], [role="menuitem"]')) return;
                      onRowClick(row);
                    } : undefined}
                    onKeyDown={onRowClick ? (event) => {
                      if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onRowClick(row); }
                    } : undefined}
                  >
                    {selection && (
                      <TableCell className={cn(TD, 'w-10')}>
                        <Checkbox
                          aria-label={`Selecionar ${selection.rowLabel(row)}`}
                          checked={selected}
                          disabled={!!selection.isSelectable && !selection.isSelectable(row)}
                          onCheckedChange={(checked) => selection.onChange(checked === true ? [...selection.selected, id] : selection.selected.filter((item) => item !== id))}
                        />
                      </TableCell>
                    )}
                    {columns.map((column) => (
                      <TableCell key={column.key} className={cn(TD, column.align === 'right' && 'text-right tabular-nums', column.hideBelow && HIDE[column.hideBelow], column.className)}>
                        {column.render(row)}
                      </TableCell>
                    ))}
                    {trailing && (
                      <TableCell className={cn(TD, 'text-right', rowMenu && 'w-12')}>
                        {rowActions ? <div className="flex items-center justify-end gap-1">{rowActions(row)}</div> : rowMenu && <RowMenu items={rowMenu(row)} label={rowMenuLabel ? rowMenuLabel(row) : 'Ações'} />}
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
        </TableBody>
      </Table>
    </div>
  );
}

/** Menu ⋮ das linhas e dos cabeçalhos de detalhe. */
export function RowMenu({ items, label }: { items: MenuItem[]; label: string }) {
  const visible = items.filter((item) => !item.hidden);
  if (!visible.some((item) => !item.separator && !item.group)) return null;
  return (
    <Dropdown
      align="end"
      items={visible}
      trigger={(props) => (
        <button type="button" aria-label={label} className="inline-flex size-9 items-center justify-center rounded-md text-foreground hover:bg-muted aria-expanded:bg-muted" {...props}>
          <EllipsisVertical size={20} aria-hidden />
        </button>
      )}
    />
  );
}

export const PAGE_SIZES = [30, 60, 100] as const;

/** Paginação: "Resultados por página", "Página X de Y · N resultado(s)" e setas. */
export function TablePagination({ page, pageSize, total, onPage, onPageSize }: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  onPageSize?: (size: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const button = 'flex size-8 items-center justify-center rounded-md border border-input text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:border-border disabled:text-muted-foreground disabled:hover:bg-transparent';
  return (
    <nav aria-label="Paginação" className="flex flex-wrap items-center justify-end gap-x-6 gap-y-3 py-4 text-sm text-foreground">
      {onPageSize && total > PAGE_SIZES[0] && (
        <label className="flex items-center gap-3">
          <span>Resultados por página</span>
          <select
            value={pageSize}
            onChange={(event) => onPageSize(Number(event.target.value))}
            className="h-8 rounded-md border border-input bg-background px-2 text-sm"
          >
            {PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
      )}
      <span role="status" className="tabular-nums">Página {Math.min(page, pages)} de {pages} · {total.toLocaleString('pt-BR')} resultado(s)</span>
      <div className="flex gap-1.5">
        <button type="button" className={button} disabled={page <= 1} aria-label="Página anterior" onClick={() => onPage(page - 1)}>
          <ChevronLeft size={16} aria-hidden />
        </button>
        <button type="button" className={button} disabled={page >= pages} aria-label="Próxima página" onClick={() => onPage(page + 1)}>
          <ChevronRight size={16} aria-hidden />
        </button>
      </div>
    </nav>
  );
}

/** Barra das ações em lote: quantidade selecionada, botões e "Limpar seleção". */
export function BulkBar({ count, children, onClear, busy }: { count: number; children: ReactNode; onClear: () => void; busy?: boolean }) {
  if (!count) return null;
  return (
    <div role="region" aria-label="Ações em lote" aria-busy={busy || undefined} className="mb-3 flex flex-wrap items-center gap-2 rounded-md bg-primary-soft px-4 py-2 text-sm text-primary-soft-foreground">
      <strong className="font-semibold">{count} selecionado(s)</strong>
      {children}
      <button type="button" className="ml-auto text-foreground hover:underline" onClick={onClear} disabled={busy}>Limpar seleção</button>
    </div>
  );
}
