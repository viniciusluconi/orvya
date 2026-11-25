import type { MouseEventHandler } from 'react';
import type { ActivityStatus } from '@orvya/shared';
import { RowActionButton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

const statusColors = {
  OPEN: 'border-muted-foreground bg-transparent',
  DONE: 'border-success bg-success',
  CANCELED: 'border-destructive bg-destructive',
} satisfies Record<ActivityStatus, string>;

export function ActivityCompletionButton({ status, label, disabled, transitioning, onClick }: {
  status: ActivityStatus;
  label: string;
  disabled: boolean;
  transitioning?: boolean;
  onClick: MouseEventHandler<HTMLButtonElement>;
}) {
  return (
    <RowActionButton label={label} aria-pressed={status === 'DONE'} disabled={disabled} onClick={onClick}
      className={cn('size-7 cursor-pointer rounded-full p-0', transitioning && 'disabled:opacity-100')}>
      <span aria-hidden="true" data-activity-completion={status}
        className={cn('size-3 shrink-0 rounded-full border-[1.5px]', statusColors[status])} />
    </RowActionButton>
  );
}
