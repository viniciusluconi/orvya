import type { HTMLAttributes } from 'react';
import { cn } from '@orvya/ui/lib/utils';

/**
 * Símbolo do ODSign (o "O" com o canto superior esquerdo reto), com o mesmo contrato dos ícones do app: caixa `.app-icon`
 * com `data-symbol` e tamanho pelo contexto (20 px no menu lateral, 24 px no recuado). O desenho vem no ultramar oficial
 * da marca (`text-odsign`, clareado no tema escuro); `className` pode trocar a cor. Na grade de 120, o símbolo de 100
 * ocupa 5/6 da caixa, perto dos 80% de altura dos ícones do app (512 de 640).
 * A marca é sempre cheia: o item ativo do menu se distingue pelo fundo e pelo semibold; o `filled` (falso no menu) é ignorado.
 */
export function OdsignSymbol({
  className,
  filled: _filled,
  ...props
}: Omit<HTMLAttributes<HTMLSpanElement>, 'children'> & { filled?: boolean }) {
  return (
    <span
      data-slot="icon"
      aria-hidden
      {...props}
      data-symbol="odsign"
      className={cn('app-icon text-odsign', className)}
    >
      <svg viewBox="-10 -10 120 120" fill="currentColor" aria-hidden="true" focusable="false">
        <path d="M0 0H50A50 50 0 0 1 100 50A50 50 0 0 1 50 100A50 50 0 0 1 0 50ZM25 50A25 25 0 1 0 75 50A25 25 0 1 0 25 50Z" />
      </svg>
    </span>
  );
}
