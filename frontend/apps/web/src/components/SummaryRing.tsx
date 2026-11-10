import type { ReactNode } from 'react';
import { cn } from '@orvya/ui/lib/utils';
import { formatBRL } from '@orvya/shared';

/** O arco representa a participação do valor no total; o conteúdo fica no centro. */
export function SummaryRing({ value, total, color, children, className }: {
  value: number;
  total: number;
  color: string;
  children: ReactNode;
  className?: string;
}) {
  const radius = 22;
  const length = 2 * Math.PI * radius;
  const arc = total > 0 ? Math.min(1, Math.max(0, value / total)) * length : 0;
  return (
    <span className={cn('relative inline-flex aspect-square w-28 max-w-full shrink-0 items-center justify-center', className)}>
      <svg viewBox="0 0 56 56" className="absolute inset-0 size-full" aria-hidden="true">
        <circle cx="28" cy="28" r={radius} fill="none" stroke="var(--border)" strokeWidth="5" />
        {arc > 0 && <circle cx="28" cy="28" r={radius} fill="none" stroke={color} strokeWidth="5" strokeDasharray={`${arc} ${length}`} transform="rotate(-90 28 28)" />}
      </svg>
      <span className="relative flex min-w-0 max-w-[70%] items-center justify-center">{children}</span>
    </span>
  );
}

/** Apresentação comum dos resumos: quantidade no círculo e valor logo abaixo. */
export function CountValueRing({ count, total, color, value, showValue = true, loading = false, textClass }: {
  count: number;
  total: number;
  color: string;
  value: string | number;
  showValue?: boolean;
  loading?: boolean;
  textClass?: string;
}) {
  return (
    <>
      {loading ? <span className="size-28 max-w-full animate-pulse rounded-full border-[10px] border-border" aria-hidden /> : (
        <SummaryRing value={count} total={total} color={color} className={textClass}>
          <span className="text-[24px] font-semibold tabular-nums">{count.toLocaleString('pt-BR')}</span>
        </SummaryRing>
      )}
      <span className={cn('max-w-full truncate text-lg font-normal tabular-nums', textClass, loading && 'invisible')}>{showValue ? formatBRL(value) : 'R$ ••••••'}</span>
    </>
  );
}
