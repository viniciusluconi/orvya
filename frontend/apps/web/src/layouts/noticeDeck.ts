import { cn } from '@orvya/ui/lib/utils';

/** Lugar de um card na pilha do fim do menu (teste grátis, lembrete da OAB e Novidades): na frente ou atrás. */
export type DeckPlace = 'front' | 'back';

/** Posição na pilha: `depth` 0 é o card da frente, 1 o logo atrás dele e assim por diante; `behind` é quantos ficam atrás. */
export interface DeckSpot {
  depth: number;
  behind: number;
}

export const deckPlace = (spot: DeckSpot | undefined): DeckPlace | undefined =>
  spot ? (spot.depth === 0 ? 'front' : 'back') : undefined;

/*
 * Pilha do fim do menu, no desenho dos cards de novidades do Chatwoot: os cards dividem a mesma célula da grade (todos
 * com a altura do maior); o da frente inteiro e os de trás menores (95%, 90%, 85% e 80%), 12 px mais altos por nível e
 * mais transparentes (90%, 70%, 50% e 30%), mostrando só a borda de cima. Do sexto em diante, e o card que sai ao ser
 * dispensado, encolhem para 75%, sobem 64 px e somem. Tudo muda em 500 ms, com saída suave (`ease-out`); quem pede
 * menos movimento vê a troca direta.
 */
const LEVELS = [
  'z-50 scale-100 translate-y-0 opacity-100',
  'z-40 scale-[0.95] -translate-y-3 opacity-90',
  'z-30 scale-[0.9] -translate-y-6 opacity-70',
  'z-20 scale-[0.85] -translate-y-9 opacity-50',
  'z-10 scale-[0.8] -translate-y-12 opacity-30',
];
const GONE = 'z-0 scale-75 -translate-y-16 opacity-0 pointer-events-none';

/** Tempo da saída do card dispensado, o mesmo da transição da pilha. */
export const DECK_LEAVE_MS = 500;

/** Classes do card: fora da pilha (`undefined`), no nível dele ou saindo (`leaving`). */
export function deckCardClass(spot: DeckSpot | undefined, leaving = false) {
  if (!spot) return 'mx-2 mt-2 mb-1';
  return cn(
    'relative col-start-1 row-start-1 motion-safe:transition-all motion-safe:duration-500 motion-safe:ease-out',
    leaving ? GONE : (LEVELS[spot.depth] ?? GONE),
  );
}

/**
 * A pilha: grade de uma célula com 8 px dos lados. Com mais de um card, 32 px em cima (as bordas dos cards de trás e a
 * pílula "Dispensar tudo") e 16 px embaixo (a metade de baixo da seta que alterna os cards, centrada na borda do card da
 * frente); com um só, 8 px em cima e 4 px embaixo. O espaço muda com a mesma transição.
 */
export function deckClass(stacked: boolean) {
  return cn(
    'group/notices relative grid shrink-0 grid-cols-1 px-2 motion-safe:transition-[padding] motion-safe:duration-500 motion-safe:ease-out',
    stacked ? 'pt-8 pb-4' : 'pt-2 pb-1',
    'group-data-[collapsible=icon]:p-0',
  );
}

/** Pílula branca da pilha (20 px de altura, contorno claro), que aparece ao passar o mouse ou com o foco na pilha. */
const DECK_PILL =
  'absolute inset-x-0 z-[60] mx-auto flex h-5 w-fit cursor-pointer items-center gap-1 rounded-full border-0 bg-card px-2 text-xs text-muted-foreground outline outline-1 outline-border opacity-0 pointer-events-none transition-all duration-200 hover:text-foreground group-hover/notices:opacity-100 group-hover/notices:pointer-events-auto group-focus-within/notices:opacity-100 group-focus-within/notices:pointer-events-auto group-data-[collapsible=icon]:hidden';

/** "Dispensar tudo", no topo da pilha, a 4 px da borda de cima: a pílula com o ×. */
export const DECK_DISMISS_ALL = cn(DECK_PILL, 'top-1');

/**
 * A seta que alterna os cards em sequência: só o ícone, sem fundo nem contorno, centrada na borda de baixo do card da
 * frente (por cima dele) e um pouco transparente (60%), firme no hover e com o foco do teclado. Sempre à mostra.
 */
export const DECK_NEXT =
  'absolute inset-x-0 bottom-1.5 z-[60] mx-auto flex size-5 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-muted-foreground opacity-60 transition-all duration-200 hover:text-foreground hover:opacity-100 focus-visible:opacity-100 group-data-[collapsible=icon]:hidden';
