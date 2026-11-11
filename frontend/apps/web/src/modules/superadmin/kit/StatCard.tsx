import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from '@orvya/ui/icons';
import { Skeleton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { TONE_TEXT, type Tone } from './tone';

export interface StatCardProps {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  tone?: Tone;
  /** Leva à listagem já filtrada pelo indicador. */
  to?: string;
  icon?: ReactNode;
  loading?: boolean;
}

/** Indicador compacto: rótulo, valor em destaque e detalhe. Com `to`, vira link com seta. */
export function StatCard({ label, value, detail, tone = 'default', to, icon, loading }: StatCardProps) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="m-0 truncate text-sm text-muted-foreground">{label}</p>
        {to && <ChevronRight size={16} className="shrink-0 text-muted-foreground" aria-hidden />}
      </div>
      <div className="mt-1 flex items-end justify-between gap-3">
        <div className="min-w-0">
          {loading ? (
            <Skeleton height={32} width={96} />
          ) : (
            <p className={cn('m-0 truncate text-2xl font-semibold tabular-nums @[16rem]:text-3xl', TONE_TEXT[tone])}>{value}</p>
          )}
          {detail && !loading && <p className="m-0 truncate text-xs text-muted-foreground">{detail}</p>}
        </div>
        {icon && !loading && <span aria-hidden className={cn('mb-0.5 shrink-0 [&_:is(svg,[data-symbol])]:size-5.5', TONE_TEXT[tone])}>{icon}</span>}
      </div>
    </>
  );
  const shell = '@container block min-w-0 rounded-lg border border-border bg-background px-5 py-4 text-foreground no-underline';
  if (to) return <Link to={to} className={cn(shell, 'transition-colors hover:border-input')}>{body}</Link>;
  return <div className={shell}>{body}</div>;
}

/** Até quatro indicadores por listagem, lado a lado a partir de 1280px. */
export function StatGrid({ children, columns = 4, label = 'Indicadores' }: { children: ReactNode; columns?: 2 | 3 | 4; label?: string }) {
  return (
    <section aria-label={label} className={cn('mb-6 grid gap-4 sm:grid-cols-2', columns === 3 && 'xl:grid-cols-3', columns === 4 && 'xl:grid-cols-4')}>
      {children}
    </section>
  );
}
