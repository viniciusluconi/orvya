import { cn } from '@orvya/ui/lib/utils';
import { useMembers } from '@/lib/lookups';
import { dateTime } from '@/lib/format';
import type { Activity } from './api';

type ResultActivity = Pick<Activity, 'status' | 'completionResult' | 'completedAt' | 'completedById'>;

/** "(Nome às dd/mm/aaaa hh:mm)": quem escreveu e quando; omite o que não for conhecido. */
export function authorSignature(
  userId: string | null | undefined,
  at: string | null | undefined,
  name: (id?: string | null) => string,
) {
  const who = userId ? name(userId) : '—';
  const when = at ? dateTime(at).replace(', ', ' ') : '';
  const parts = [who !== '—' ? who : '', when].filter(Boolean);
  return parts.length ? `(${parts.join(' às ')})` : '';
}

/** Quem concluiu (ou cancelou) e quando. */
export function completionSignature(
  activity: Pick<ResultActivity, 'completedAt' | 'completedById'>,
  name: (id?: string | null) => string,
) {
  return authorSignature(activity.completedById, activity.completedAt, name);
}

/**
 * Resultado (concluída) ou motivo (cancelada), só enquanto a atividade está encerrada. Sem texto, o registro aparece
 * do mesmo jeito, como "Concluída" ou "Cancelada", com quem encerrou e quando (10/12/2026).
 */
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
  if (activity.status === 'OPEN') return null;
  const result = activity.completionResult?.trim();
  const signature = completionSignature(activity, name);
  if (!result && !signature) return null;
  const canceled = activity.status === 'CANCELED';
  const label = result
    ? canceled
      ? 'Motivo do cancelamento'
      : 'Resultado'
    : canceled
      ? 'Cancelada'
      : 'Concluída';

  return (
    <div
      className={cn(
        'w-full min-w-0 text-sm font-normal whitespace-pre-wrap [overflow-wrap:anywhere]',
        block
          ? 'rounded-md border border-border bg-muted px-4 py-3 text-foreground'
          : 'text-muted-foreground',
        className,
      )}
    >
      <span className={cn('font-medium', block && result && 'mb-1 block')}>
        {block || !result ? label : `${label}: `}
      </span>
      {result}
      {/* Na janela, com texto, quem registrou fica numa linha própria, depois de uma linha em branco; nas listas, e
          sem texto, segue na mesma linha. */}
      {signature &&
        (block && result ? (
          <span className="mt-4 block text-xs text-muted-foreground">{signature}</span>
        ) : (
          <span className="text-xs text-muted-foreground"> {signature}</span>
        ))}
    </div>
  );
}
