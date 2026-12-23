import type { MouseEventHandler } from 'react';
import type { ActivityStatus } from '@orvya/shared';
import { RowActionButton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

// Concluídas e canceladas com aspecto de desativado (10/12/2026): círculo cheio no cinza claro das bordas. O botão segue
// clicável, para reabrir e marcar como não concluída.
const statusColors = {
  OPEN: 'border-muted-foreground bg-transparent',
  DONE: 'border-border bg-border',
  CANCELED: 'border-border bg-border',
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
      data-round-action=""
      disabled={disabled}
      onClick={onClick}
      // Fundo do hover em círculo, como o próprio ícone (23/12/2026, pedido do dono); os demais botões seguem com 9 px.
      className={cn('no-fill cursor-pointer rounded-full!', transitioning && 'disabled:opacity-100')}
    >
      <span
        aria-hidden="true"
        data-activity-completion={status}
        className={cn('size-4 shrink-0 rounded-full border-[1.5px]', statusColors[status])}
      />
    </RowActionButton>
  );
}
