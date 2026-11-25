/* Classes compartilhadas das listas da Área de trabalho (doc 01 §3.2; screenshots 02 e 07). */

/** Lista com divisórias no quadro das listas (`.list-frame`: borda e raio de 8 px), usada nas listas de tarefas e na lixeira. */
export const listClass = 'list-frame m-0 list-none p-0';
/**
 * Linha da lista, com o recuo e o espaço depois do checkbox da tabela (20 px na borda e 16 px entre os itens) e os ícones
 * no centro da altura; as ações aparecem ao passar o mouse ou focar (sempre visíveis em telas pequenas e de toque).
 */
export const rowClass = 'group/row relative flex min-h-[var(--size-table-row-h)] items-center gap-4 border-b border-border px-[var(--size-list-inset)] py-3 hover:bg-list-hover max-md:flex-wrap';
export const rowFocusClass = 'bg-accent';
export const rowMainClass = 'flex min-w-0 flex-1 flex-col gap-1';
export const titlePlainClass = 'inline-flex items-center gap-2 text-sm font-normal text-foreground';
export const rowMetaClass = 'flex flex-wrap items-center gap-2 text-sm text-muted-foreground';
export const rowActionsClass =
  'list-actions pointer-events-none ml-auto flex shrink-0 items-center justify-end gap-0 opacity-0 transition-opacity [--list-action-compact:var(--space-2)] group-focus-within/row:pointer-events-auto group-focus-within/row:opacity-100 group-hover/row:pointer-events-auto group-hover/row:opacity-100 max-md:pointer-events-auto max-md:flex-wrap max-md:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100';
export const noResultsClass = 'py-6 text-sm text-muted-foreground';
