import { cx } from './scope';

/** Indicador linear do Material 3. `value` de 0 a 100; `indeterminate`: sem medida, o trecho da barra corre pelo trilho. */
export function UiProgress({
  value = null,
  tone = 'accent',
  label,
  indeterminate = false,
  className,
}: {
  value?: number | null;
  tone?: 'accent' | 'success' | 'warning' | 'danger';
  label?: string;
  indeterminate?: boolean;
  className?: string;
}) {
  const pct = value === null ? 0 : Math.min(100, Math.max(0, Math.round(value)));
  return (
    <div
      className={cx('ods-progress', indeterminate && 'ods-progress--indeterminate', className)}
      data-tone={tone}
      data-empty={value === null && !indeterminate ? 'true' : undefined}
      role={label ? 'progressbar' : undefined}
      aria-label={label}
      aria-valuenow={label && value !== null && !indeterminate ? pct : undefined}
      aria-valuemin={label ? 0 : undefined}
      aria-valuemax={label ? 100 : undefined}
      aria-hidden={label ? undefined : true}
    >
      {indeterminate ? <span /> : pct > 0 && <span style={{ width: `${pct}%` }} />}
    </div>
  );
}
