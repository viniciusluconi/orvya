import { Icon } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { PRIORITY_LABEL, PRIORITY_LEVELS, type PriorityLevel } from '@orvya/shared';

/**
 * Cor do ícone de cada prioridade: alta vermelha, média âmbar, baixa verde; sem prioridade fica cinza.
 * Com `!`: o item de menu em foco/hover pinta os filhos com a cor de destaque, e o ícone deve manter a sua.
 */
const PRIORITY_COLOR: Record<PriorityLevel, string> = { 3: 'text-destructive!', 2: 'text-warning!', 1: 'text-success!', 0: 'text-muted-foreground!' };

/** Nível válido da escala (valores fora dela contam como "sem prioridade"). */
export const priorityOf = (value: number | null | undefined): PriorityLevel =>
  (PRIORITY_LEVELS as readonly number[]).includes(value ?? 0) ? (value as PriorityLevel) : 0;

/** "Prioridade alta", "Prioridade baixa"… ou "Sem prioridade". */
export const priorityText = (value: number | null | undefined) => {
  const level = priorityOf(value);
  return level === 0 ? PRIORITY_LABEL[0] : `Prioridade ${PRIORITY_LABEL[level].toLowerCase()}`;
};

/** Ícone de prioridade: "!" na cor do nível; cinza quando não há prioridade. */
export function PriorityFlag({ value, size = 20, className }: { value: number | null | undefined; size?: number; className?: string }) {
  const level = priorityOf(value);
  return <Icon name="priority_high" size={size} className={cn(PRIORITY_COLOR[level], className)} aria-hidden />;
}
