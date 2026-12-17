'use client';

/*
 * AI Elements › Suggestion (registry.ai-sdk.dev/suggestion.json): as sugestões de pergunta em pílulas que quebram linha,
 * centralizadas, no desenho da imagem de referência do dono (11/12/2026).
 */
import type { ComponentProps } from 'react';
import { cn } from '@orvya/ui/lib/utils';

export type SuggestionsProps = ComponentProps<'div'>;

/** Pílulas em linhas, centralizadas, com 8 px entre elas nos dois sentidos. */
export const Suggestions = ({ className, children, ...props }: SuggestionsProps) => (
  <div className={cn('flex w-full flex-wrap items-center justify-center gap-2', className)} {...props}>
    {children}
  </div>
);

export type SuggestionProps = Omit<ComponentProps<'button'>, 'onClick'> & {
  suggestion: string;
  onClick?: (suggestion: string) => void;
};

/*
 * Pílula da imagem de referência: 30 px de altura, borda e texto em azul-acinzentado (os dois saem do azul-escuro da marca,
 * --identity-primary-dark-soft, misturado ao fundo e a um cinza), 12 px (pedido do dono), 12 px de respiro e sombra curta
 * embaixo. No hover, um laranja claro (10% do laranja do Assistente sobre o fundo); no tema escuro, a borda e o texto do tema.
 * É um <button> simples, e não o Button do shadcn: o chatwoot.css (fora das camadas) pinta todo botão outline de cinza
 * sem borda e venceria estas classes.
 */
export const Suggestion = ({ suggestion, onClick, className, children, ...props }: SuggestionProps) => (
  <button
    type="button"
    className={cn(
      'inline-flex h-[30px] shrink-0 cursor-pointer items-center justify-center rounded-full border whitespace-nowrap',
      'border-[color:color-mix(in_srgb,var(--identity-primary-dark-soft)_20%,var(--background))] bg-background px-3',
      'text-[12px] leading-none font-normal text-[color:color-mix(in_srgb,var(--identity-primary-dark-soft)_47.5%,var(--identity-navy-subtle))]',
      'shadow-[0_1px_3px_color-mix(in_srgb,var(--foreground)_8%,transparent)] transition-colors select-none',
      'hover:bg-[color:color-mix(in_srgb,var(--identity-captain-violet)_10%,var(--background))] disabled:pointer-events-none disabled:opacity-50',
      'dark:border-border dark:text-foreground',
      className,
    )}
    onClick={() => onClick?.(suggestion)}
    {...props}
  >
    {children || suggestion}
  </button>
);
