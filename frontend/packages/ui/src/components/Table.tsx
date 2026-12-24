import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { SortAscIcon, SortDescIcon, SortIcon } from '@orvya/ui/icons';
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
import { Button, IconButton } from './Button';
import { Checkbox, Select } from './Form';
import { EmptyState } from './Layout';
import { Icon } from './Icon';
import { Dropdown, useContextMenu, type MenuItem } from './Popover';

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
      data-slot="table-surface"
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
  /** Chave de ordenação enviada à API quando difere de `key` (implica `sortable`). */
  sortKey?: string;
  /** Esconde uma coluna secundária abaixo desta largura (as essenciais ficam sempre, inclusive no modo cartão). */
  hideBelow?: 'md' | 'lg' | 'xl';
}

const HIDE_BELOW: Record<NonNullable<Column<unknown>['hideBelow']>, string> = {
  md: 'max-md:hidden!',
  lg: 'max-lg:hidden!',
  xl: 'max-xl:hidden!',
};
const sortKeyOf = <T,>(column: Column<T>) => column.sortKey ?? (column.sortable ? column.key : undefined);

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
  /** dd/mm/aaaa (112 px partia a data em duas linhas em algumas fontes de peso médio; 120 desde 12/12/2026). */
  date: 120,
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
  /** Nome da linha na seleção ("Selecionar …"). */
  getRowLabel?: (row: T) => string;
  /** Nome acessível da linha clicável (ex.: "Abrir revisão de Financeiro"). */
  rowLabel?: (row: T) => string;
  rowHref?: (row: T) => string;
  linkColumnKey?: string;
  renderRowLink?: (row: T, children: ReactNode) => ReactNode;
  /** Menu ⋮ da linha, sempre visível (no lugar de `actions`). */
  rowMenu?: (row: T) => MenuItem[];
  rowMenuLabel?: (row: T) => string;
  /**
   * Menu do botão direito na linha: as ações em lote que cabem naquele registro, aplicadas só a ele, sem precisar
   * selecionar. As linhas que não podem ser selecionadas ficam sem o menu.
   */
  contextMenu?: (row: T) => MenuItem[];
  /** Linha esmaecida (ex.: registro excluído). */
  muted?: (row: T) => boolean;
  /** Recarregando com a página anterior visível. */
  refreshing?: boolean;
  /**
   * Linha que se expande: uma seta no fim da linha abre `renderExpanded(row)` logo abaixo, sem sair da lista. O
   * conteúdo só é montado quando a linha abre (carregamento sob demanda fica com quem renderiza).
   */
  renderExpanded?: (row: T) => ReactNode;
  /** Nome acessível da seta (ex.: "Resumo de Ação de cobrança"). */
  expandLabel?: (row: T) => string;
  /** Onde fica a seta: no fim da linha, à direita (padrão), ou no início. */
  expandAt?: 'start' | 'end';
}

/** Menu ⋮ das linhas e dos cabeçalhos de detalhe: some quando nenhum item está disponível. */
/**
 * Botão "Mais ações" (⋮) do app inteiro: listagens, cabeçalhos das páginas de detalhe e cartões. O mesmo layout dos
 * demais botões só de ícone, quadrado com o raio dos controles e o cinza claro (desde 05/12/2026; antes, redondo nas
 * linhas e com contorno no processo). `triggerRef` recebe o botão, para devolver o foco a ele.
 */
export function RowMenu({
  items,
  label,
  triggerRef,
}: {
  items: MenuItem[];
  label: string;
  triggerRef?: { current: HTMLButtonElement | null };
}) {
  const visible = items.filter((item) => !item.hidden);
  if (!visible.some((item) => !item.separator && !item.group)) return null;
  return (
    <Dropdown
      align="end"
      items={visible}
      trigger={(props) => (
        <IconButton
          label={label}
          data-more-actions=""
          {...props}
          ref={(el: HTMLButtonElement | null) => {
            props.ref.current = el;
            if (triggerRef) triggerRef.current = el;
          }}
        >
          <Icon name="ellipsis-v" />
        </IconButton>
      )}
    />
  );
}

/* Abaixo de 1024px a tabela vira uma lista de cartões; o rótulo da coluna vem de `data-label`. */
const cardTable = 'max-lg:block max-lg:w-full';
// Conserva os cabeçalhos na árvore acessível sem pôr botões invisíveis no percurso de Tab dos cartões.
const clippedHeader = 'max-lg:absolute max-lg:size-px! max-lg:overflow-hidden max-lg:[clip-path:inset(50%)]';
const cardBody = 'max-lg:block';
const cardRow = 'max-lg:mb-4 max-lg:block max-lg:rounded-lg max-lg:border max-lg:py-3 max-lg:last:border!';
const cardCell =
  'max-lg:flex max-lg:h-auto max-lg:justify-between max-lg:gap-4 max-lg:px-[var(--size-list-inset)] max-lg:py-2';
/* O rótulo fica sempre à esquerda: nas colunas numéricas (`align: 'right'`) o `text-right` da célula vale só para o valor. */
const cardLabel =
  'max-lg:before:shrink-0 max-lg:before:grow-0 max-lg:before:basis-[35%] max-lg:before:text-left max-lg:before:text-xs max-lg:before:font-normal max-lg:before:text-muted-foreground max-lg:before:content-[attr(data-label)] max-lg:before:[overflow-wrap:anywhere]';

/**
 * Ações da linha que surgem no hover ou no foco da linha (`group/row`), com o mesmo fade e leve deslize em todas as
 * listas (`.list-actions`, em `styles/global.css`, que também as mantém visíveis com um menu aberto). Ficam sempre
 * visíveis nas telas de toque e abaixo de 768 px, onde não há hover. É a mesma regra da tabela, das listas de anexos,
 * de andamentos e de publicações.
 */
export const rowActionsClass =
  'list-actions opacity-0 translate-x-2 pointer-events-none ' +
  'group-hover/row:pointer-events-auto group-hover/row:translate-x-0 group-hover/row:opacity-100 ' +
  'group-focus-within/row:pointer-events-auto group-focus-within/row:translate-x-0 group-focus-within/row:opacity-100 ' +
  'max-md:pointer-events-auto max-md:translate-x-0 max-md:opacity-100 ' +
  'pointer-coarse:pointer-events-auto pointer-coarse:translate-x-0 pointer-coarse:opacity-100 ' +
  '[@media(hover:none)]:pointer-events-auto [@media(hover:none)]:translate-x-0 [@media(hover:none)]:opacity-100';

/**
 * Botões só de ícone das ações da linha com 31 px no desktop (eram 38 px e esticavam as linhas de uma linha só além do
 * padrão compacto das listas, desde 12/12/2026). Nos cartões (abaixo de 1024 px) fica o tamanho de toque.
 */
const compactRowButtons = 'lg:[&_button[data-size^=icon]]:size-(--control-h-sm)';

/** Na tabela, as ações também ficam visíveis no modo cartão (abaixo de 1024 px). */
const rowActions = `flex justify-end gap-0 [&_.row]:gap-0 ${rowActionsClass} ${compactRowButtons} max-lg:pointer-events-auto max-lg:translate-x-0 max-lg:opacity-100`;

/** Elementos interativos da linha: o clique neles (inclusive nos menus abertos a partir dela) não abre a linha. */
const INTERACTIVE =
  'a, button, input, select, textarea, label, details, summary, [role="button"], [role="checkbox"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="dialog"]';

/**
 * Tabela única do design system (doc 02 §4.10), usada em todas as listagens do aplicativo e do Super Admin: seleção,
 * ações da linha (no hover ou o menu ⋮ sempre visível), ordenação, skeleton, vazio, erro e recarga com a página
 * anterior visível. Abaixo de 1024 px vira uma lista de cartões.
 */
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
  rowLabel,
  rowHref,
  linkColumnKey,
  renderRowLink,
  rowMenu,
  rowMenuLabel,
  contextMenu,
  muted,
  refreshing,
  renderExpanded,
  expandLabel,
  expandAt = 'end',
}: TableProps<T>) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const context = useContextMenu();
  const toggleExpanded = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const expandable = !!renderExpanded;
  const allIds = rows.filter((row) => !isRowSelectable || isRowSelectable(row)).map(rowKey);
  const selection = new Set(selected);
  const allChecked = allIds.length > 0 && allIds.every((id) => selection.has(id));
  const labels = columns.map((c) => c.label ?? (typeof c.header === 'string' ? c.header : ''));
  const sortable = columns.filter((column) => !!sortKeyOf(column));
  const trailing = !!actions || !!rowMenu;
  const span = columns.length + (selectable ? 1 : 0) + (trailing ? 1 : 0) + (expandable ? 1 : 0);
  const showCardSelection = selectable && !loading && rows.length > 0;
  const atEnd = expandAt === 'end';
  const expandHead = (
    <TableHead
      scope="col"
      aria-label="Detalhes"
      className={cn('w-9', atEnd && 'w-12', showCardSelection && clippedHeader)}
    />
  );
  const expandCell = (r: T, id: string, open: boolean) => (
    <TableCell
      className={cn(
        'w-9',
        atEnd ? 'w-12 text-right' : 'pr-0',
        cardCell,
        'max-lg:w-auto',
        atEnd && 'max-lg:justify-end',
      )}
      onClick={(e) => e.stopPropagation()}
    >
      <IconButton
        label={expandLabel ? expandLabel(r) : 'Ver detalhes'}
        variant="ghost"
        size="icon-xs"
        aria-expanded={open}
        data-row-expand
        onClick={() => toggleExpanded(id)}
      >
        <Icon name="angle-right" className={cn('transition-transform', open && 'rotate-90')} />
      </IconButton>
    </TableCell>
  );
  if (error) return <>{error}</>;
  return (
    // O contêiner da tabela rola só na horizontal: vazia no modo cartão, ela fica sem altura e o cabeçalho reservado aos
    // leitores de tela (1px) não pode transformá-la numa região rolável sem foco.
    <div
      role={caption ? 'region' : undefined}
      aria-label={caption}
      data-slot="data-table"
      className={cn(
        'w-full min-w-0 transition-opacity [&>[data-slot=table-container]]:overflow-y-hidden',
        refreshing && 'opacity-60',
      )}
      aria-busy={loading || refreshing || undefined}
    >
      {selectable && onSelectAllResults && !!selectionTotal && (
        <div className="mb-3 flex flex-wrap items-center gap-3 text-sm" aria-live="polite">
          <Button
            variant="link"
            size="sm"
            loading={selectingAllResults}
            disabled={loading || selected.length === selectionTotal}
            onClick={onSelectAllResults}
          >
            Selecionar todos os {selectionTotal} resultados
          </Button>
          {selected.length > 0 && (
            <>
              <span>
                {selected.length} {selected.length === 1 ? 'selecionado' : 'selecionados'}
              </span>
              <Button variant="link" size="sm" onClick={() => onSelectedChange?.([])}>
                Limpar seleção
              </Button>
            </>
          )}
        </div>
      )}
      {onSort && sortable.length > 0 && (
        <div className="mb-4 hidden max-lg:flex">
          <Select
            aria-label="Ordenar por"
            value={
              sort && sortable.some((column) => sortKeyOf(column) === sort.key)
                ? `${sort.key}: ${sort.dir}`
                : ''
            }
            onChange={(event) => {
              const [key, dir] = event.target.value.split(': ');
              onSort({ key, dir: dir === 'desc' ? 'desc' : 'asc' });
            }}
            options={[
              { value: '', label: 'Ordenação padrão', disabled: true },
              ...sortable.flatMap((column) =>
                ['asc', 'desc'].map((dir) => ({
                  value: `${sortKeyOf(column)}: ${dir}`,
                  label: `${column.label ?? (typeof column.header === 'string' ? column.header : column.key)} · ${dir === 'asc' ? 'Crescente' : 'Decrescente'}`,
                })),
              ),
            ]}
          />
        </div>
      )}
      <ShadTable className={cn('border-collapse', cardTable)}>
        {caption && <TableCaption className="sr-only">{caption}</TableCaption>}
        <TableHeader className={showCardSelection ? 'max-lg:block' : clippedHeader}>
          <TableRow className={showCardSelection ? 'max-lg:block max-lg:border-b-0!' : undefined}>
            {expandable && expandAt === 'start' && expandHead}
            {selectable && (
              <TableHead
                scope="col"
                aria-label="Seleção"
                className="w-10 max-lg:flex max-lg:w-full max-lg:items-center"
              >
                <Checkbox
                  label="Selecionar todos desta página"
                  className="lg:[&>label]:sr-only"
                  checked={allChecked}
                  disabled={loading || selectingAllResults || allIds.length === 0}
                  indeterminate={!allChecked && allIds.some((id) => selection.has(id))}
                  onCheckedChange={(checked) => {
                    const next = new Set(selected);
                    allIds.forEach((id) => (checked === true ? next.add(id) : next.delete(id)));
                    onSelectedChange?.([...next]);
                  }}
                />
              </TableHead>
            )}
            {columns.map((c) => {
              const key = sortKeyOf(c);
              const current = !!key && sort?.key === key;
              return (
                <TableHead
                  scope="col"
                  key={c.key}
                  className={cn(
                    showCardSelection && clippedHeader,
                    c.align === 'right' && 'text-right',
                    c.hideBelow && HIDE_BELOW[c.hideBelow],
                  )}
                  aria-label={key && onSort ? (typeof c.header === 'string' ? c.header : c.label) : undefined}
                  style={{ width: c.width }}
                  aria-sort={current ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                >
                  {key && onSort ? (
                    <ShadButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-table-sort
                      className={cn(
                        'cursor-pointer text-xs font-normal uppercase text-muted-foreground hover:bg-transparent hover:text-foreground hover:no-underline dark:hover:bg-transparent max-lg:hidden',
                        c.align === 'right' ? '-mr-3' : '-ml-3',
                      )}
                      onClick={() => onSort({ key, dir: current && sort!.dir === 'asc' ? 'desc' : 'asc' })}
                    >
                      {c.header}
                      {current ? (
                        sort!.dir === 'asc' ? (
                          <SortAscIcon className="size-[10px]" />
                        ) : (
                          <SortDescIcon className="size-[10px]" />
                        )
                      ) : (
                        <SortIcon className="size-[10px] text-muted-foreground" />
                      )}
                    </ShadButton>
                  ) : (
                    c.header
                  )}
                </TableHead>
              );
            })}
            {trailing && (
              <TableHead
                scope="col"
                aria-label="Ações"
                // A coluna de ações encolhe até o tamanho dos botões (`w-px` numa tabela automática): a sobra de largura
                // vai para a coluna principal, e não para um vazio à direita (desde 12/12/2026).
                className={cn(showCardSelection && clippedHeader, 'lg:w-px', rowMenu && 'w-12')}
              />
            )}
            {expandable && expandAt === 'end' && expandHead}
          </TableRow>
        </TableHeader>
        <TableBody className={cardBody}>
          {loading
            ? Array.from({ length: 5 }, (_, i) => (
                <TableRow key={i} className={cn('', cardRow)}>
                  <TableCell colSpan={span} className="max-lg:block">
                    <Skeleton className="h-3.5 w-full" />
                  </TableCell>
                </TableRow>
              ))
            : rows.map((r) => {
                const id = rowKey(r);
                const open = expandable && expanded.has(id);
                return (
                  <Fragment key={id}>
                    <TableRow
                      data-state={selection.has(id) ? 'selected' : undefined}
                      data-muted={muted?.(r) || undefined}
                      data-menu-open={context.openKey === id || undefined}
                      onContextMenu={
                        contextMenu && (!isRowSelectable || isRowSelectable(r))
                          ? (e) => context.open(e, id, () => contextMenu(r))
                          : undefined
                      }
                      className={cn(
                        'group/row',
                        onRowClick && 'cursor-pointer',
                        muted?.(r) && 'opacity-60',
                        // Aberta, a linha (já no cinza do hover pelo `has-aria-expanded`) emenda no degradê da expansão,
                        // sem a divisória entre as duas (o `!` vence a cor da borda do chatwoot.css, fora das camadas).
                        open && 'border-b-transparent!',
                        cardRow,
                      )}
                      tabIndex={onRowClick && !rowHref ? 0 : undefined}
                      aria-label={onRowClick && rowLabel ? rowLabel(r) : undefined}
                      onClick={
                        onRowClick
                          ? (e) => {
                              if ((e.target as Element).closest(INTERACTIVE)) return;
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
                      {expandable && expandAt === 'start' && expandCell(r, id, open)}
                      {selectable && (
                        <TableCell
                          className={cn('w-10', cardCell, 'max-lg:w-auto')}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Checkbox
                            aria-label={`Selecionar ${getRowLabel ? getRowLabel(r) : id}`}
                            checked={selection.has(id)}
                            disabled={
                              loading || selectingAllResults || (isRowSelectable && !isRowSelectable(r))
                            }
                            onCheckedChange={(checked) =>
                              onSelectedChange?.(
                                checked === true ? [...selected, id] : selected.filter((x) => x !== id),
                              )
                            }
                          />
                        </TableCell>
                      )}
                      {columns.map((c, i) => (
                        <TableCell
                          key={c.key}
                          data-label={labels[i]}
                          className={cn(
                            'whitespace-normal',
                            // Valores e números (alinhados à direita) nunca partem a linha: "R$ 1.234,56" fica inteiro.
                            c.align === 'right' && 'text-right tabular-nums lg:whitespace-nowrap',
                            cardCell,
                            labels[i] && cardLabel,
                            c.hideBelow && HIDE_BELOW[c.hideBelow],
                          )}
                        >
                          {/* No modo cartão, o selo de situação longo (ex.: "Aguardando repasse da disputa") quebra dentro da
                            célula em vez de passar da borda; o selo cresce em altura (badge.tsx). */}
                          <div
                            className={cn(
                              'min-w-0 [overflow-wrap:anywhere] max-lg:flex-1 max-lg:[&_[data-slot=badge]]:max-w-full max-lg:[&_[data-slot=badge]]:whitespace-normal',
                              c.align === 'right' && 'max-lg:text-right',
                            )}
                          >
                            {rowHref && (linkColumnKey ? c.key === linkColumnKey : i === 0) ? (
                              renderRowLink ? (
                                renderRowLink(r, c.render(r))
                              ) : (
                                <a
                                  data-slot="table-row-link"
                                  href={rowHref(r)}
                                  className="text-primary-text transition-colors hover:text-primary-text-hover"
                                >
                                  {c.render(r)}
                                </a>
                              )
                            ) : (
                              c.render(r)
                            )}
                          </div>
                        </TableCell>
                      ))}
                      {trailing && (
                        <TableCell
                          className={cn(
                            'overflow-hidden lg:whitespace-nowrap',
                            cardCell,
                            'max-lg:justify-end',
                            rowMenu && 'lg:w-12',
                          )}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {actions ? (
                            <div
                              className={
                                actionsVisibility === 'always'
                                  ? `list-actions flex justify-end gap-0 ${compactRowButtons}`
                                  : rowActions
                              }
                            >
                              {actions(r)}
                            </div>
                          ) : (
                            <div className={`list-actions flex justify-end ${compactRowButtons}`}>
                              {rowMenu && (
                                <RowMenu
                                  items={rowMenu(r)}
                                  label={rowMenuLabel ? rowMenuLabel(r) : 'Ações'}
                                />
                              )}
                            </div>
                          )}
                        </TableCell>
                      )}
                      {expandable && expandAt === 'end' && expandCell(r, id, open)}
                    </TableRow>
                    {/* Expansão num degradê do cinza do hover (o da linha aberta) até o fundo da página, sem divisória em
                        cima (16/12/2026; antes, bg-muted/40 com a borda). O hover não muda o fundo. */}
                    {open && (
                      <TableRow
                        data-row-expanded
                        className={cn(
                          'bg-transparent bg-linear-to-b from-list-hover to-background hover:bg-transparent focus-within:bg-transparent',
                          cardRow,
                        )}
                      >
                        <TableCell colSpan={span} className="whitespace-normal max-lg:block">
                          {renderExpanded!(r)}
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                );
              })}
        </TableBody>
      </ShadTable>
      {!loading &&
        rows.length === 0 &&
        (empty ?? <EmptyState compact illustration="search" title="Nenhum resultado encontrado" />)}
      {context.menu}
    </div>
  );
}

export const Sub = ({ children }: { children: ReactNode }) => (
  <span className="mt-1 block text-sm text-muted-foreground">{children}</span>
);
export const TableCount = ({ children }: { children: ReactNode }) => (
  <p className="mt-0 mb-3 text-sm text-muted-foreground">{children}</p>
);

/**
 * Barra das ações em lote no formato do HubSpot (17/12/2026; antes, cinza com o menu "Ações"): branca, com contorno fino,
 * a quantidade selecionada, "Selecionar todos os N resultados" (todas as páginas dos filtros atuais), as ações em linha
 * (ícone e nome, até cinco; as demais no "Mais") e o X de limpar a seleção à direita. `children` fica depois das ações
 * (avisos ou botões próprios da tela).
 * Fica fixa na parte de baixo da página, numa linha só, e desliza de baixo para cima ao abrir e de volta para baixo ao
 * fechar (24/12/2026, pedido do dono; antes, acima da lista). Dentro de uma janela, continua no lugar em que foi posta.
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
  const anchor = useRef<HTMLSpanElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const shown = count > 0;
  /** Último conteúdo com seleção: é ele que aparece enquanto a barra fecha. */
  const last = useRef<ReactNode>(null);
  // Onde a barra fica: fixa embaixo, na largura da página, ou no lugar (`inline`), dentro de uma janela.
  const [place, setPlace] = useState<{ inline: boolean; left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    if (!shown) {
      // Ao fechar, a barra desliza para baixo antes de sair da tela (a duração é a de `bulk-bar-slide-out`).
      const timer = setTimeout(() => setPlace(null), 220);
      return () => clearTimeout(timer);
    }
    const inline = !!anchor.current?.closest('[role=dialog]');
    const page = anchor.current?.closest('[data-page-content], main') ?? document.body;
    const update = () => {
      const { left, width } = page.getBoundingClientRect();
      setPlace((now) =>
        now && now.inline === inline && now.left === left && now.width === width
          ? now
          : { inline, left, width },
      );
    };
    update();
    window.addEventListener('resize', update);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(page);
    return () => {
      window.removeEventListener('resize', update);
      observer?.disconnect();
    };
  }, [shown]);
  // Uma linha só: sem largura, primeiro aproxima as ações e depois deixa só os ícones delas.
  useLayoutEffect(() => {
    const items = bar.current?.querySelector('.bulk-bar-items');
    if (!bar.current || !items) return;
    delete bar.current.dataset.fit;
    for (const fit of ['tight', 'icons']) {
      if (items.scrollWidth <= items.clientWidth) break;
      bar.current.dataset.fit = fit;
    }
  });
  const closing = !shown;
  if (closing) {
    if (!place || place.inline) return null;
    return createPortal(
      <div
        className="bulk-bar-dock"
        data-closing=""
        aria-hidden
        inert
        style={{ left: place.left, width: place.width }}
      >
        {last.current}
      </div>,
      document.body,
    );
  }
  // Até seis ações cabem na barra; com mais, as cinco primeiras ficam nela e o resto vai para o "Mais".
  const items = (actions ?? []).filter(
    (item) => !item.hidden && !item.separator && !item.group && item.label,
  );
  const inlineActions = items.length <= 6 ? items : items.slice(0, 5);
  const moreActions = items.length <= 6 ? [] : items.slice(5);
  const content = (
    <div ref={bar} className="bulk-bar" role="region" aria-label="Ações em lote">
      <div className="bulk-bar-items">
        <strong className="font-semibold">
          {count} {count === 1 ? 'selecionado' : 'selecionados'}
        </strong>
        {onSelectAll && !!total && (
          <Button
            variant="link"
            size="sm"
            loading={selectingAll}
            disabled={disabled || count >= total}
            onClick={onSelectAll}
          >
            Selecionar todos os {total} resultados
          </Button>
        )}
        {inlineActions.map((item, i) => (
          <button
            key={i}
            type="button"
            className="bulk-bar-action"
            title={typeof item.label === 'string' ? item.label : undefined}
            data-danger={item.danger || undefined}
            disabled={disabled || selectingAll || item.disabled}
            onClick={item.onClick}
          >
            {item.icon}
            <span className={item.icon ? 'bulk-bar-label' : undefined}>{item.label}</span>
          </button>
        ))}
        {moreActions.length > 0 && (
          <Dropdown
            trigger={(p) => (
              <button type="button" className="bulk-bar-action" disabled={disabled || selectingAll} {...p}>
                Mais
                <Icon name="angle-down" />
              </button>
            )}
            items={moreActions}
          />
        )}
        {children}
      </div>
      <IconButton
        label="Limpar seleção"
        variant="ghost"
        size="icon-xs"
        className="no-fill bulk-bar-clear"
        disabled={disabled || selectingAll}
        onClick={onClear}
      >
        <Icon name="times" />
      </IconButton>
    </div>
  );
  last.current = content;
  return (
    <>
      <span ref={anchor} hidden />
      {place &&
        (place.inline
          ? content
          : createPortal(
              <div className="bulk-bar-dock" style={{ left: place.left, width: place.width }}>
                {content}
              </div>,
              document.body,
            ))}
    </>
  );
}
