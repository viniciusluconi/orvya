import { Icon } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { PRIORITY_LABEL, PRIORITY_LEVELS, type PriorityLevel } from '@orvya/shared';

/** Nível válido da escala (valores fora dela contam como "sem prioridade"). */
export const priorityOf = (value: number | null | undefined): PriorityLevel =>
  (PRIORITY_LEVELS as readonly number[]).includes(value ?? 0) ? (value as PriorityLevel) : 0;

/** "Prioridade alta", "Prioridade baixa"… ou "Sem prioridade". */
export const priorityText = (value: number | null | undefined) => {
  const level = priorityOf(value);
  return level === 0 ? PRIORITY_LABEL[0] : `Prioridade ${PRIORITY_LABEL[level].toLowerCase()}`;
};

/**
 * Estrela de prioridade, só em preto e dourado: sem prioridade, contorno preto; baixa, contorno dourado;
 * média, meia estrela dourada; alta, estrela dourada preenchida.
 * Com `!`: o item de menu em foco/hover pinta os filhos com a cor de destaque, e a estrela deve manter a sua.
 */
export function PriorityFlag({ value, size = 20, className }: { value: number | null | undefined; size?: number; className?: string }) {
  const level = priorityOf(value);
  return (
    <span aria-hidden data-priority={level} className={cn('relative inline-flex shrink-0', level === 0 ? 'text-foreground! **:text-foreground!' : 'text-priority-gold! **:text-priority-gold!', className)} style={{ width: size, height: size }}>
      <Icon name="star" size="100%" filled={level === 3} />
      {level === 2 && <Icon name="star_half" size="100%" filled className="absolute inset-0" />}
    </span>
  );
}
