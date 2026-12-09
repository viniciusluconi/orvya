import type { MouseEventHandler } from 'react';
import type { ActivityStatus } from '@orvya/shared';
import { RowActionButton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

const statusColors = {
  OPEN: 'border-muted-foreground bg-transparent',
  DONE: 'border-success bg-success',
  CANCELED: 'border-destructive bg-destructive',
} satisfies Record<ActivityStatus, string>;

/** Círculo de concluir das listagens de atividades: sem fundo em repouso (`no-fill`); o hover é o das ações da lista (`[data-row-action]`, styles/global.css). */
export function ActivityCompletionButton({
  status,
  label,
  disabled,
  transitioning,
  onClick,
}: {
  status: ActivityStatus;
  label: string;
  disabled: boolean;
  transitioning?: boolean;
  onClick: MouseEventHandler<HTMLButtonElement>;
}) {
  return (
    <RowActionButton
      label={label}
      aria-pressed={status === 'DONE'}
      disabled={disabled}
      onClick={onClick}
      className={cn('no-fill cursor-pointer', transitioning && 'disabled:opacity-100')}
    >
      <span
        aria-hidden="true"
        data-activity-completion={status}
        className={cn('size-4 shrink-0 rounded-full border-[1.5px]', statusColors[status])}
      />
    </RowActionButton>
  );
}
