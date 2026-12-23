const PX = { sm: 16, md: 24, lg: 48 } as const;
const STROKE = { sm: 2, md: 3, lg: 4 } as const;

/** Indicador circular do Material 3. `decorative`: o texto ao lado já diz o que carrega. */
export function UiSpinner({
  size = 'md',
  label = 'Carregando...',
  decorative = false,
}: {
  size?: keyof typeof PX;
  label?: string;
  decorative?: boolean;
}) {
  const stroke = (STROKE[size] * 48) / PX[size];
  return (
    <span
      role={decorative ? undefined : 'status'}
      aria-hidden={decorative || undefined}
      className="ods-spinner"
      style={{ width: `${PX[size]}px`, height: `${PX[size]}px` }}
    >
      <svg className="block animate-spin" viewBox="0 0 48 48" width="100%" height="100%" aria-hidden="true">
        <circle cx="24" cy="24" r={24 - stroke / 2 - 1} strokeWidth={stroke} />
      </svg>
      {!decorative && <span className="sr-only">{label}</span>}
    </span>
  );
}
