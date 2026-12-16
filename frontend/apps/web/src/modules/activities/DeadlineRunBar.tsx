import { Button, Icon, IconButton } from '@orvya/ui';
import type { DeadlineRun } from './deadlineRun';

/**
 * Barra do modo prazo, no topo do painel da atividade: posição na fila, anterior e próxima, Reprogramar e Concluir
 * (os dois avançam) e o X que sai do modo. `reschedule` é o botão de agenda da própria atividade.
 */
export function DeadlineRunBar({
  run,
  index,
  busy,
  canComplete,
  reschedule,
  onGo,
  onComplete,
  onExit,
}: {
  run: DeadlineRun;
  index: number;
  busy?: boolean;
  canComplete: boolean;
  reschedule?: React.ReactNode;
  onGo: (index: number) => void;
  onComplete: () => void;
  onExit: () => void;
}) {
  const total = run.items.length;
  return (
    <div
      role="toolbar"
      aria-label={`Modo prazo: ${run.label}`}
      data-deadline-run
      className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-border bg-list-selected px-4 py-2 sm:px-6"
    >
      <strong className="mr-auto text-sm font-semibold" aria-live="polite">
        Prazo {index + 1} de {total}
        <span className="ml-2 font-normal text-muted-foreground">{run.label}</span>
      </strong>
      <IconButton
        label="Anterior"
        size="icon-sm"
        disabled={busy || index === 0}
        onClick={() => onGo(index - 1)}
      >
        <Icon name="angle-left" />
      </IconButton>
      <IconButton
        label="Próxima"
        size="icon-sm"
        disabled={busy || index >= total - 1}
        onClick={() => onGo(index + 1)}
      >
        <Icon name="angle-right" />
      </IconButton>
      {reschedule}
      <Button size="sm" icon={<Icon name="check" />} disabled={busy || !canComplete} onClick={onComplete}>
        Concluir
      </Button>
      <IconButton label="Sair do modo prazo" size="icon-sm" disabled={busy} onClick={onExit}>
        <Icon name="times" />
      </IconButton>
    </div>
  );
}
