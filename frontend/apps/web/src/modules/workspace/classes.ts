/* Classes compartilhadas das listas da Área de trabalho (doc 01 §3.2; screenshots 02 e 07). */

/** Lista com divisórias no quadro das listas (`.list-frame`: borda e raio de 8 px), usada nas listas de tarefas e na lixeira. */
export const listClass = 'list-frame m-0 list-none p-0';
/**
 * Linha da lista, com o recuo e o espaço depois do checkbox da tabela (20 px na borda e 16 px entre os itens) e os ícones
 * no centro da altura; as ações aparecem ao passar o mouse ou focar (sempre visíveis em telas pequenas e de toque).
 */
export const rowClass =
  'group/row relative flex min-h-[var(--size-table-row-h)] items-center gap-4 border-b border-border px-[var(--size-list-inset)] py-3 hover:bg-list-hover max-md:flex-wrap';
export const rowFocusClass = 'bg-accent';
export const rowMainClass = 'flex min-w-0 flex-1 flex-col gap-1';
export const titlePlainClass = 'inline-flex items-center gap-2 text-sm font-normal text-foreground';
export const rowMetaClass = 'flex flex-wrap items-center gap-2 text-sm text-muted-foreground';
