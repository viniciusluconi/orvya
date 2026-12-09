import { cn } from '@orvya/ui/lib/utils';
import { useMembers } from '@/lib/lookups';
import { dateTime } from '@/lib/format';
import type { Activity } from './api';

type ResultActivity = Pick<Activity, 'status' | 'completionResult' | 'completedAt' | 'completedById'>;

/** "(Nome às dd/mm/aaaa hh:mm)": quem concluiu e quando; omite o que não for conhecido. */
export function completionSignature(
  activity: Pick<ResultActivity, 'completedAt' | 'completedById'>,
  name: (id?: string | null) => string,
) {
  const who = activity.completedById ? name(activity.completedById) : '—';
  const when = activity.completedAt ? dateTime(activity.completedAt).replace(', ', ' ') : '';
  const parts = [who !== '—' ? who : '', when].filter(Boolean);
  return parts.length ? `(${parts.join(' às ')})` : '';
}

/** Resultado (concluída) ou motivo (cancelada): texto simples que só aparece enquanto a atividade está encerrada. */
export function ActivityResult({
  activity,
  block,
  className,
}: {
  activity: ResultActivity;
  block?: boolean;
  className?: string;
}) {
  const { name } = useMembers();
  const result = activity.completionResult?.trim();
  if (activity.status === 'OPEN' || !result) return null;
  const signature = completionSignature(activity, name);
  const label = activity.status === 'CANCELED' ? 'Motivo do cancelamento' : 'Resultado';

  return (
    <div
      className={cn(
        'w-full min-w-0 text-sm font-normal whitespace-pre-wrap [overflow-wrap:anywhere]',
        block ? 'rounded-md bg-muted px-4 py-3 text-foreground' : 'text-muted-foreground',
        className,
      )}
    >
      <span className={cn('font-medium', block && 'mb-1 block')}>{block ? label : `${label}: `}</span>
      {result}
      {signature && <span className="text-muted-foreground"> {signature}</span>}
    </div>
  );
}
