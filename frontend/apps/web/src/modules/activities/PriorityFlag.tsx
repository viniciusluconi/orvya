import { Icon, type IconSize } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { PRIORITY_LABEL, PRIORITY_LEVELS, type PriorityLevel } from '@orvya/shared';

/** Nível válido da escala (valores fora dela contam como "sem prioridade"). */
export const priorityOf = (value: number | null | undefined): PriorityLevel =>
  value != null && (PRIORITY_LEVELS as readonly number[]).includes(value) ? (value as PriorityLevel) : 0;

/** "Prioridade alta", "Prioridade baixa"… ou "Sem prioridade". */
export const priorityText = (value: number | null | undefined) => {
  const level = priorityOf(value);
  return level === 0 ? PRIORITY_LABEL[0] : `Prioridade ${PRIORITY_LABEL[level].toLowerCase()}`;
};

const priorityColors = {
  0: 'text-muted-foreground!',
  1: 'text-primary-text!',
  2: 'text-priority-gold!',
  3: 'text-destructive!',
} satisfies Record<PriorityLevel, string>;

/** Ícone da prioridade: o ponto de exclamação (`exclamation`), na cor do nível. */
export function PriorityFlag({
  value,
  size = 'md',
  className,
}: {
  value: number | null | undefined;
  size?: IconSize;
  className?: string;
}) {
  const level = priorityOf(value);
  return (
    <span
      aria-hidden
      data-priority={level}
      className={cn('inline-flex shrink-0 **:text-inherit!', priorityColors[level], className)}
      style={{ width: `var(--icon-${size})`, height: `var(--icon-${size})` }}
    >
      <Icon name="exclamation" size="100%" />
    </span>
  );
}
