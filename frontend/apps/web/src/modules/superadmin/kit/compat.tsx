import type { ReactNode } from 'react';
import {
  Badge, Card, DescriptionList, EmptyState, FilterButton, Modal, Pagination, SearchBox, Table, Toolbar,
  type BadgeTone, type Column, type IllustrationName, type MenuItem,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import type { SortState } from './useListParams';

/*
 * Adaptadores de compatibilidade, sem marcação própria: só traduzem as propriedades antigas do kit para os componentes
 * únicos de `@orvya/ui`. Existem porque as telas do mecanismo de revisão (Funcionalidades › Revisões e Integrações ›
 * Anthropic e GitHub: ReviewsTab, ReviewDrawer, AnthropicPanel e GitHubPanel) são somente leitura na revisão do design
 * system. As demais telas do painel usam `@orvya/ui` direto; não use estes nomes em código novo. Quando aquelas telas
 * forem migradas, este arquivo deve ser apagado (ver docs/modulos/revisoes/design-system.md).
 */

/** Tons antigos do kit → tons do `Badge`. */
export type Tone = 'default' | 'accent' | 'success' | 'warning' | 'danger' | 'muted';
const TONE_BADGE: Record<Tone, BadgeTone> = { default: 'neutral', accent: 'info', success: 'success', warning: 'warning', danger: 'danger', muted: 'neutral' };

/** @deprecated Use `Badge` de `@orvya/ui`. */
export function ToneBadge({ tone = 'default', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <Badge tone={TONE_BADGE[tone]} className={className}>{children}</Badge>;
}

/** @deprecated Use `Card` (`flush`) de `@orvya/ui`. */
export function AdminCard({ title, actions, children, flush, className, id }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean; className?: string; id?: string }) {
  return <Card title={title} action={actions} flush={flush} wrapperClassName={className} id={id}>{children}</Card>;
}

/** @deprecated Use `DescriptionList` (`inline`, `divided`) de `@orvya/ui`. */
export function KeyValues({ items, divided }: { items: [ReactNode, ReactNode][]; divided?: boolean }) {
  return <DescriptionList inline divided={divided} items={items} />;
}

/** @deprecated Use `Modal` (`placement="drawer"`) de `@orvya/ui`. */
export function Drawer({ open, onClose, title, description, wide, children, footer, headerActions }: {
  open: boolean; onClose: () => void; title: ReactNode; description?: string; wide?: boolean; children: ReactNode; footer?: ReactNode; headerActions?: ReactNode;
}) {
  return <Modal open={open} onClose={onClose} title={title} description={description} placement="drawer" size={wide ? 'medium' : 'narrow'} footer={footer} headerActions={headerActions}>{children}</Modal>;
}

/** @deprecated Use `Toolbar` e `FilterButton` de `@orvya/ui`. */
export function FilterBar({ children, className, label = 'Filtros' }: { children: ReactNode; className?: string; label?: string }) {
  return <Toolbar role="search" aria-label={label} className={className}>{children}</Toolbar>;
}

/** @deprecated Use `SearchBox` (`onCommit`) de `@orvya/ui`. */
export function SearchInput({ value, onChange, placeholder, label, minLength = 2, className }: { value: string; onChange: (value: string) => void; placeholder: string; label?: string; minLength?: number; className?: string }) {
  return <SearchBox type="search" autoComplete="off" inputLabel={label ?? placeholder} placeholder={placeholder} className={className} value={value} onCommit={onChange} minLength={minLength} />;
}

export interface FilterOption { value: string; label: string; count?: number }

/** @deprecated Use `FilterButton` de `@orvya/ui` com todos os grupos da página. */
export function FilterMenu({ label, value, options, onChange, multiple, allLabel }: { label: string; value: string; options: FilterOption[]; onChange: (value: string) => void; multiple?: boolean; placeholder?: string; allLabel?: string }) {
  return <FilterButton label={label} groups={[{ key: 'value', title: label, options, multiple, allLabel }]} value={{ value }} onApply={(next) => onChange(next.value ?? '')} />;
}

export interface DataColumn<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  sortKey?: string;
  align?: 'left' | 'right';
  className?: string;
  hideBelow?: 'md' | 'lg' | 'xl';
}

export interface DataTableProps<T> {
  caption: string;
  columns: DataColumn<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  refreshing?: boolean;
  sort?: SortState | null;
  onSort?: (sort: SortState) => void;
  selection?: { selected: string[]; onChange: (ids: string[]) => void; isSelectable?: (row: T) => boolean; rowLabel: (row: T) => string };
  rowMenu?: (row: T) => MenuItem[];
  rowActions?: (row: T) => ReactNode;
  onRowClick?: (row: T) => void;
  rowLabel?: (row: T) => string;
  rowMenuLabel?: (row: T) => string;
  muted?: (row: T) => boolean;
  empty: { title: string; description?: string; action?: ReactNode; illustration?: IllustrationName };
}

/** @deprecated Use `Table` de `@orvya/ui`. */
export function DataTable<T>({ caption, columns, rows, rowKey, loading, error, onRetry, refreshing, sort, onSort, selection, rowMenu, rowMenuLabel, rowActions, onRowClick, rowLabel, muted, empty }: DataTableProps<T>) {
  const tableColumns: Column<T>[] = columns.map((column) => ({ key: column.key, header: column.header, render: column.render, sortKey: column.sortKey, align: column.align, hideBelow: column.hideBelow }));
  return (
    <Table<T>
      caption={caption}
      columns={tableColumns}
      rows={rows ?? []}
      rowKey={rowKey}
      loading={!!loading && !rows}
      refreshing={refreshing}
      error={error && !rows ? <ErrorCard error={error} onRetry={onRetry} /> : undefined}
      sort={sort}
      onSort={onSort}
      selectable={!!selection}
      selected={selection?.selected}
      onSelectedChange={selection?.onChange}
      isRowSelectable={selection?.isSelectable}
      getRowLabel={selection?.rowLabel}
      rowMenu={rowActions ? undefined : rowMenu}
      rowMenuLabel={rowMenuLabel}
      actions={rowActions}
      actionsVisibility="always"
      onRowClick={onRowClick}
      rowLabel={rowLabel}
      muted={muted}
      empty={<EmptyState compact illustration={empty.illustration ?? 'empty'} title={empty.title} description={empty.description} action={empty.action} />}
    />
  );
}

/** @deprecated Use `Pagination` de `@orvya/ui`. */
export function TablePagination({ page, pageSize, total, onPage, onPageSize }: { page: number; pageSize: number; total: number; onPage: (page: number) => void; onPageSize?: (size: number) => void }) {
  return <Pagination page={page} pageSize={pageSize} total={total} onPage={onPage} onPageSize={onPageSize} />;
}
