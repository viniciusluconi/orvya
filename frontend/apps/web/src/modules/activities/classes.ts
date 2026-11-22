/* Classes compartilhadas do modal de formulário e da página flutuante de atividades. */

/**
 * Posição do link de ação logo abaixo de um campo (ex.: "Criar nova lista"); o visual é o do `Button` `link` `inline`
 * de `@orvya/ui`.
 */
export const linkSmClass = 'mt-0.5 w-fit! self-start';
/** Controles lado a lado que quebram linha quando falta espaço. */
export const inlineClass = 'flex flex-wrap items-center gap-2 [&>*]:min-w-0';

/** As ações ocupam espaço próprio na linha e ficam sempre visíveis no celular e em telas de toque. */
export const activityRowActions =
  'list-actions pointer-events-none -translate-x-1 opacity-0 group-hover/row:pointer-events-auto group-hover/row:translate-x-0 group-hover/row:opacity-100 group-focus-within/row:pointer-events-auto group-focus-within/row:translate-x-0 group-focus-within/row:opacity-100 max-md:pointer-events-auto max-md:translate-x-0 max-md:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:translate-x-0 pointer-coarse:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:translate-x-0 [@media(hover:none)]:opacity-100';
