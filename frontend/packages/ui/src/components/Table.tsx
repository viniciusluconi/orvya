import type { ReactNode } from 'react';
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon } from '@orvya/ui/icons';
import {
  Table as ShadTable,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@orvya/ui/shadcn/table';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { Skeleton } from '@orvya/ui/shadcn/skeleton';
import { cn } from '@orvya/ui/lib/utils';
import { Button } from './Button';
import { Checkbox, Select } from './Form';
import { EmptyState } from './Layout';
import { Icon } from './Icon';
import { Dropdown, type MenuItem } from './Popover';

/** Estrutura compartilhada para matrizes, cabeçalhos agrupados e linhas arrastáveis. */
export function TableSurface({
  caption,
  children,
  className,
  compact,
}: {
  caption: string;
  children: ReactNode;
  className?: string;
  compact?: boolean;
}) {
  return (
    <div
      className="w-full min-w-0 overflow-x-auto [&>[data-slot=table-container]]:overflow-visible"
      role="region"
      aria-label={caption}
      tabIndex={0}
      data-horizontal-scroll
    >
      <ShadTable className={cn(compact && '[&_th]:h-8 [&_td]:py-1.5', className)}>
        <TableCaption className="sr-only">{caption}</TableCaption>
        {children}
      </ShadTable>
    </div>
  );
}

export interface Column<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  /** Nome textual usado no cartão responsivo quando header contém JSX. */
  label?: string;
  align?: 'left' | 'right';
  width?: number | string;
  sortable?: boolean;
}

/**
 * Larguras padrão das colunas (referência: lista de Processos). A coluna principal fica com ~40%,
 * colunas de texto secundárias dividem o restante e dados curtos (datas, valores, status) ocupam só
 * o necessário, para que as listas tenham a mesma proporção em todo o app.
 */
export const COLUMN_WIDTH = {
  /** Coluna principal (identificação do registro). */
  primary: '40%',
  /** Segunda coluna de texto, quando a lista tem outras colunas de texto depois dela. */
  secondary: '24%',
  /** dd/mm/aaaa */
  date: 112,
  /** dd/mm/aaaa hh:mm ou tempo relativo. */
  dateTime: 152,
  /** Valores monetários (alinhados à direita). */
  money: 128,
  /** Quantidades, percentuais e durações. */
  number: 96,
  /** Nome de pessoa: responsável, autor, titular. */
  person: 176,
  /** Status/situação (badge). */
  status: 136,
  /** Categorias curtas: tipo, perfil, forma, ambiente. */
  short: 120,
  /** Documentos e códigos: CPF/CNPJ, telefone, OAB, IP. */
  code: 160,
} as const;

export interface TableProps<T> {
  columns: Column<T>[];
  rows: T[];
  rowKey: (r: T) => string;
  onRowClick?: (r: T) => void;
  selectable?: boolean;
  isRowSelectable?: (row: T) => boolean;
  selected?: string[];
  onSelectedChange?: (ids: string[]) => void;
  selectionTotal?: number;
  onSelectAllResults?: () => void;
  selectingAllResults?: boolean;
  actions?: (r: T) => ReactNode;
  /** Mantém ações essenciais visíveis, como o pagamento de uma fatura. */
  actionsVisibility?: 'hover' | 'always';
  loading?: boolean;
  empty?: ReactNode;
  error?: ReactNode;
  sort?: { key: string; dir: 'asc' | 'desc' } | null;
  onSort?: (s: { key: string; dir: 'asc' | 'desc' }) => void;
  caption?: string;
  getRowLabel?: (row: T) => string;
  rowHref?: (row: T) => string;
  linkColumnKey?: string;
  renderRowLink?: (row: T, children: ReactNode) => ReactNode;
}

/* Abaixo de 1024px a tabela vira uma lista de cartões; o rótulo da coluna vem de `data-label`. */
const cardTable = 'max-lg:block max-lg:w-full';
const cardHeader = 'max-lg:absolute max-lg:size-px max-lg:overflow-hidden max-lg:[clip-path:inset(50%)]';
const cardBody = 'max-lg:block';
const cardRow = 'max-lg:mb-4 max-lg:block max-lg:rounded-md max-lg:border max-lg:py-3 max-lg:last:border!';
const cardCell = 'max-lg:flex max-lg:h-auto max-lg:justify-between max-lg:gap-4 max-lg:px-[var(--size-list-inset)] max-lg:py-2';
const cardLabel =
  'max-lg:before:shrink-0 max-lg:before:grow-0 max-lg:before:basis-[35%] max-lg:before:text-[11px] max-lg:before:font-semibold max-lg:before:text-muted-foreground max-lg:before:uppercase max-lg:before:content-[attr(data-label)] max-lg:before:[overflow-wrap:anywhere]';

/** Ações da linha aparecem no hover/foco; em telas de toque e no modo cartão ficam sempre visíveis. */
const rowActions =
  'list-actions flex justify-end gap-0 [&_.row]:gap-0 opacity-0 translate-x-2 pointer-events-none ' +
  'group-hover/row:pointer-events-auto group-hover/row:translate-x-0 group-hover/row:opacity-100 ' +
  'group-focus-within/row:pointer-events-auto group-focus-within/row:translate-x-0 group-focus-within/row:opacity-100 ' +
  'max-lg:pointer-events-auto max-lg:translate-x-0 max-lg:opacity-100 ' +
  'pointer-coarse:pointer-events-auto pointer-coarse:translate-x-0 pointer-coarse:opacity-100 ' +
  '[@media(hover:none)]:pointer-events-auto [@media(hover:none)]:translate-x-0 [@media(hover:none)]:opacity-100';

/** Tabela do design system (doc 02 §4.10): seleção, ações no hover, ordenação, skeleton e vazio. */
export function Table<T>({
  columns,
  rows,
  rowKey,
  onRowClick,
  selectable,
  isRowSelectable,
  selected = [],
  onSelectedChange,
  selectionTotal,
  onSelectAllResults,
  selectingAllResults,
  actions,
  actionsVisibility = 'hover',
  loading,
  empty,
  error,
  sort,
  onSort,
  caption,
  getRowLabel,
  rowHref,
  linkColumnKey,
  renderRowLink,
}: TableProps<T>) {
  const allIds = rows.filter(row => !isRowSelectable || isRowSelectable(row)).map(rowKey);
  const selection = new Set(selected);
  const allChecked = allIds.length > 0 && allIds.every((id) => selection.has(id));
  const labels = columns.map((c) => c.label ?? (typeof c.header === 'string' ? c.header : ''));
  if (error) return <>{error}</>;
  return (
    // O contêiner da tabela rola só na horizontal: vazia no modo cartão, ela fica sem altura e o cabeçalho reservado aos
    // leitores de tela (1px) não pode transformá-la numa região rolável sem foco.
    <div className="w-full min-w-0 [&>[data-slot=table-container]]:overflow-y-hidden" aria-busy={loading || undefined}>
      {selectable && onSelectAllResults && !!selectionTotal && (
        <div className="mb-3 flex flex-wrap items-center gap-3 text-sm" aria-live="polite">
          <Button variant="link" size="sm" loading={selectingAllResults} disabled={loading || selected.length === selectionTotal} onClick={onSelectAllResults}>
            Selecionar todos os {selectionTotal} resultados
          </Button>
          {selected.length > 0 && <>
            <span>{selected.length} selecionado(s)</span>
            <Button variant="link" size="sm" onClick={() => onSelectedChange?.([])}>Limpar seleção</Button>
          </>}
        </div>
      )}
      {onSort && columns.some((column) => column.sortable) && <div className="mb-4 hidden max-lg:flex">
        <Select aria-label="Ordenar por" value={`${sort?.key ?? columns.find((column) => column.sortable)?.key}: ${sort?.dir ?? 'asc'}`} onChange={(event) => { const [key, dir] = event.target.value.split(': '); onSort({ key, dir: dir === 'desc' ? 'desc' : 'asc' }); }} options={columns.filter((column) => column.sortable).flatMap((column) => ['asc', 'desc'].map((dir) => ({ value: `${column.key}: ${dir}`, label: `${column.label ?? column.header} · ${dir === 'asc' ? 'Crescente' : 'Decrescente'}` })))} />
      </div>}
      <ShadTable className={cn('border-collapse', cardTable)}>
        {caption && <TableCaption className="sr-only">{caption}</TableCaption>}
        <TableHeader className={cardHeader}>
          <TableRow className="">
            {selectable && (
              <TableHead className="w-10">
                <Checkbox
                  size="lg"
                  aria-label="Selecionar todos desta página"
                  checked={allChecked}
                  disabled={loading || selectingAllResults || allIds.length === 0}
                  indeterminate={!allChecked && allIds.some((id) => selection.has(id))}
                  onCheckedChange={(checked) => {
                    const next = new Set(selected);
                    allIds.forEach((id) => ((checked === true) ? next.add(id) : next.delete(id)));
                    onSelectedChange?.([...next]);
                  }}
                />
              </TableHead>
            )}
            {columns.map((c) => (
              <TableHead
                scope="col"
                key={c.key}
                className={cn(c.align === 'right' && 'text-right')}
                style={{ width: c.width }}
                aria-sort={
                  sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined
                }
              >
                {c.sortable && onSort ? (
                  <ShadButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={cn('text-[11px] font-semibold text-muted-foreground hover:text-muted-foreground', c.align === 'right' ? '-mr-3' : '-ml-3')}
                    onClick={() =>
                      onSort({ key: c.key, dir: sort?.key === c.key && sort.dir === 'asc' ? 'desc' : 'asc' })
                    }
                  >
                    {c.header}
                    {sort?.key === c.key ? (
                      sort.dir === 'asc' ? (
                        <ArrowUpIcon className="size-3" />
                      ) : (
                        <ArrowDownIcon className="size-3" />
                      )
                    ) : (
                      <ArrowUpDownIcon className="size-3 text-muted-foreground" />
                    )}
                  </ShadButton>
                ) : (
                  c.header
                )}
              </TableHead>
            ))}
            {actions && <TableHead scope="col" aria-label="Ações" />}
          </TableRow>
        </TableHeader>
        <TableBody className={cardBody}>
          {loading
            ? Array.from({ length: 5 }, (_, i) => (
                <TableRow key={i} className={cn("", cardRow)}>
                  <TableCell colSpan={columns.length + (selectable ? 1 : 0) + (actions ? 1 : 0)} className="max-lg:block">
                    <Skeleton className="h-3.5 w-full" />
                  </TableCell>
                </TableRow>
              ))
            : rows.map((r) => {
                const id = rowKey(r);
                return (
                  <TableRow
                    key={id}
                    data-state={selection.has(id) ? 'selected' : undefined}
                    className={cn("group/row", onRowClick && 'cursor-pointer', cardRow)}
                    tabIndex={onRowClick && !rowHref ? 0 : undefined}
                    onClick={
                      onRowClick
                        ? (e) => {
                            if (
                              (e.target as Element).closest(
                                'a, button, input, select, textarea, details, summary, [role="button"], [role="checkbox"]',
                              )
                            )
                              return;
                            onRowClick(r);
                          }
                        : undefined
                    }
                    onKeyDown={
                      onRowClick
                        ? (e) => {
                            if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                              e.preventDefault();
                              onRowClick(r);
                            }
                          }
                        : undefined
                    }
                  >
                    {selectable && (
                      <TableCell className={cn('w-10', cardCell, 'max-lg:w-auto')} onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          size="lg"
                          aria-label={`Selecionar ${getRowLabel ? getRowLabel(r) : id}`}
                          checked={selection.has(id)}
                          disabled={loading || selectingAllResults || (isRowSelectable && !isRowSelectable(r))}
                          onCheckedChange={(checked) =>
                            onSelectedChange?.(
                              (checked === true) ? [...selected, id] : selected.filter((x) => x !== id),
                            )}
                        />
                      </TableCell>
                    )}
                    {columns.map((c, i) => (
                      <TableCell
                        key={c.key}
                        data-label={labels[i]}
                        className={cn('whitespace-normal', c.align === 'right' && 'text-right', cardCell, labels[i] && cardLabel)}
                      >
                        <div className={cn('min-w-0 [overflow-wrap:anywhere] max-lg:flex-1', c.align === 'right' && 'max-lg:text-right')}>
                          {rowHref && (linkColumnKey ? c.key === linkColumnKey : i === 0) ? (
                            renderRowLink ? (
                              renderRowLink(r, c.render(r))
                            ) : (
                              <a data-slot="table-row-link" href={rowHref(r)} className="text-primary-text transition-colors hover:text-primary-text-hover">
                                {c.render(r)}
                              </a>
                            )
                          ) : (
                            c.render(r)
                          )}
                        </div>
                      </TableCell>
                    ))}
                    {actions && (
                      <TableCell className={cn('overflow-hidden', cardCell, 'max-lg:justify-end')} onClick={(e) => e.stopPropagation()}>
                        <div className={actionsVisibility === 'always' ? 'list-actions flex justify-end gap-0' : rowActions}>{actions(r)}</div>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
        </TableBody>
      </ShadTable>
      {!loading &&
        rows.length === 0 &&
        (empty ?? <EmptyState compact illustration="search" title="Nenhum resultado encontrado" />)}
    </div>
  );
}

export const Sub = ({ children }: { children: ReactNode }) => <span className="mt-1 block text-sm text-muted-foreground">{children}</span>;
export const TableCount = ({ children }: { children: ReactNode }) => <p className="mt-0 mb-3 text-sm text-muted-foreground">{children}</p>;

/**
 * Barra das ações em lote, no formato da lista de Processos: quantidade selecionada, "Selecionar
 * todos os N resultados" (todas as páginas dos filtros atuais), menu "Ações" e "Limpar seleção".
 * `children` fica entre o menu e o "Limpar seleção" (avisos ou botões próprios da tela).
 */
export function BulkBar({
  count,
  children,
  onClear,
  total,
  onSelectAll,
  selectingAll,
  actions,
  disabled,
}: {
  count: number;
  children?: ReactNode;
  onClear: () => void;
  /** Total de resultados dos filtros atuais (todas as páginas). */
  total?: number;
  onSelectAll?: () => void;
  selectingAll?: boolean;
  /** Itens do menu "Ações". */
  actions?: MenuItem[];
  /** Trava o menu e a seleção de todos (ação em lote em andamento). */
  disabled?: boolean;
}) {
  if (!count) return null;
  return (
    <div className="bulk-bar-reveal">
      <div className="min-h-0 overflow-hidden">
        <div
          className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md bg-primary-action px-4 py-1 text-sm text-primary-foreground [&_.text-muted-foreground]:text-primary-foreground"
          role="region"
          aria-label="Ações em lote"
        >
          <strong className="font-semibold">{count} selecionado(s)</strong>
          {onSelectAll && !!total && (
            <Button variant="link" size="sm" className="text-primary-foreground hover:bg-white/10 hover:text-primary-foreground focus-visible:ring-white/60" loading={selectingAll} disabled={disabled || count >= total} onClick={onSelectAll}>
              Selecionar todos os {total} resultados
            </Button>
          )}
          {actions && (
            <Dropdown
              trigger={(p) => (
                <Button
                  variant="outline"
                  size="sm"
                  className="border-transparent bg-white text-primary-action hover:bg-white/90 hover:text-primary-action aria-expanded:bg-white/90 aria-expanded:text-primary-action focus-visible:ring-white/60 dark:bg-white"
                  iconRight={<Icon name="keyboard_arrow_down" size={14} />}
                  disabled={disabled || selectingAll}
                  {...p}
                >
                  Ações
                </Button>
              )}
              items={actions}
            />
          )}
          {children}
          <Button variant="ghost" size="icon-sm" aria-label="Limpar seleção" title="Limpar seleção" className="ml-auto text-primary-foreground hover:bg-white/10 hover:text-primary-foreground focus-visible:ring-white/60" disabled={disabled || selectingAll} onClick={onClear}>
            <Icon name="close" size={16} />
          </Button>
        </div>
      </div>
    </div>
  );
}
