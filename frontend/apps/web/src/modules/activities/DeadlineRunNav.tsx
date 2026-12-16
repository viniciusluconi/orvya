import { Icon, Tooltip } from '@orvya/ui';
import { closeButtonClass, cn } from '@orvya/ui/lib/utils';
import { buttonVariants } from '@orvya/ui/shadcn/button';
import type { DeadlineRun } from './deadlineRun';

/** Posição na fila do modo prazo, sob o título do painel (no lugar da linha da recorrência). */
export function DeadlineRunPosition({ run, index }: { run: DeadlineRun; index: number }) {
  return (
    <span className="text-sm text-muted-foreground" aria-live="polite" data-deadline-run>
      Prazo {index + 1} de {run.items.length} · {run.label}
    </span>
  );
}

/** Anterior e próxima do modo prazo, no cabeçalho do painel, no mesmo desenho do botão do WhatsApp e do Fechar. */
export function DeadlineRunArrows({
  run,
  index,
  disabled,
  onGo,
}: {
  run: DeadlineRun;
  index: number;
  disabled?: boolean;
  onGo: (index: number) => void;
}) {
  const arrow = (label: string, icon: 'angle-left' | 'angle-right', target: number, off: boolean) => (
    <Tooltip content={label}>
      <button
        type="button"
        aria-label={label}
        disabled={disabled || off}
        className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), closeButtonClass)}
        onClick={() => onGo(target)}
      >
        <Icon name={icon} size="md" />
      </button>
    </Tooltip>
  );
  return (
    <>
      {arrow('Anterior', 'angle-left', index - 1, index === 0)}
      {arrow('Próxima', 'angle-right', index + 1, index >= run.items.length - 1)}
    </>
  );
}
