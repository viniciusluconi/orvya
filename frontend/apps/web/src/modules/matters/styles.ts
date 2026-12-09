/* Processos — classes Tailwind compartilhadas pelas telas do módulo (e por Atendimentos). O cabeçalho dos detalhes é o
   `PageHeader` de packages/ui, o mesmo de todas as páginas. */

/** Card de tabela nas abas do processo: sem moldura, com o título e a tabela alinhados à página. */
export const flatCard =
  'rounded-none py-0 shadow-none ring-0 [&>[data-slot=card-content]]:px-0 [&>[data-slot=card-header]]:px-0';

/** Ícone ilustrado no título dos cards. */
export const cardIcon = 'inline-flex shrink-0 items-center';
/** Campos lado a lado com o rótulo acima do valor (capa e informações adicionais do processo, como na consulta processual dos tribunais). */
export const fieldGrid =
  'm-0 grid grid-cols-[repeat(auto-fill,minmax(min(220px,100%),1fr))] gap-x-6 gap-y-4 ' +
  '[&_dt]:m-0 [&_dt]:text-sm [&_dt]:text-muted-foreground [&_dd]:m-0 [&_dd]:mt-0.5 [&_dd]:min-w-0 [&_dd]:text-foreground [&_dd]:[overflow-wrap:anywhere]';
/** Linha do tempo de históricos/anotações. */
export const timeline = 'flex flex-col';
export const timelineItem =
  'grid grid-cols-[120px_minmax(0,1fr)_auto] gap-4 border-b border-border py-4 max-md:grid-cols-1';
export const timelineDate =
  'flex flex-col gap-0.5 text-sm text-muted-foreground [&_strong]:text-sm [&_strong]:font-normal [&_strong]:text-foreground';
export const timelineBody = 'flex min-w-0 flex-col gap-1';
export const timelineMeta = 'flex flex-wrap items-center gap-2 text-sm text-muted-foreground';
export const timelineActions = 'flex items-start gap-0 [--list-action-compact:var(--space-2)]';

/** Célula de título nas listagens (título + subtítulo). */
export const titleCell = 'flex flex-col gap-0.5 [&_strong]:font-medium [&_strong]:text-foreground';
export const filterChips = 'mt-3 flex flex-wrap gap-2';
