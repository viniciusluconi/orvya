/**
 * Botões só de ícone do cabeçalho (tema e sino), no padrão do botão de notificações do Efí nas cores do
 * Orvya: 38 × 38 px (a altura dos controles), circulares, borda transparente que aparece no foco, fundo de hover, foco
 * e aberto e transição de 400 ms; ícone de 20 px.
 */
export const HEADER_ICON_LOOK =
  'size-9.5 shrink-0 rounded-control-md border-[1.5px] border-transparent transition-[background-color,border-color] duration-400 ease-out motion-reduce:transition-none hover:bg-action-hover! focus-visible:border-border focus-visible:bg-action-hover focus-visible:ring-0 [&_:is(svg,[data-symbol])]:size-5!';
/**
 * Glifos cheios do cabeçalho (sino, Assistente e Monitor de buscas): 22,5 px, como no desenho do dono de 25/11/2026. Os
 * ícones de traço (tema) ficam nos 20 px do `HEADER_ICON_LOOK`.
 */
export const HEADER_ICON_GLYPH = '[&_:is(svg,[data-symbol])]:size-[22.5px]!';

/** O mesmo botão, escondido no celular, onde as ações ficam no menu. */
export const HEADER_ICON_BUTTON = `max-md:hidden ${HEADER_ICON_LOOK}`;
