import { Badge, Tooltip } from '@orvya/ui';
import { date } from '@/lib/format';
import { WAITING_ON_LABEL, type WaitingOn } from './types';

/** Selo "de quem é a vez" do atendimento ativo, com a data de início da espera na dica. */
export function WaitingBadge({ waitingOn, since }: { waitingOn?: WaitingOn | null; since?: string | null }) {
  if (!waitingOn) return null;
  const badge = (
    <Badge tone={waitingOn === 'CLIENT' ? 'warning' : 'info'}>{WAITING_ON_LABEL[waitingOn]}</Badge>
  );
  return since ? (
    <Tooltip content={`Desde ${date(since.slice(0, 10))}`}>
      <span className="inline-flex">{badge}</span>
    </Tooltip>
  ) : (
    badge
  );
}
