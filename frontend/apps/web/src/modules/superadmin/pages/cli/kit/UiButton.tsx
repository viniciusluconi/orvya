import { useLayoutEffect, useRef, type ComponentPropsWithoutRef } from 'react';
import { focusNear } from './dialog';
import { cx } from './scope';
import { UiSpinner } from './UiSpinner';

/**
 * Botão do Material 3 (36 px, pílula, 14/20 500). Teclado: o botão focado que fica indisponível (`loading` enquanto grava,
 * `disabled` depois de usado) deixaria o foco cair no início da página. Se nada mais pegou o foco (uma janela, um campo), ele
 * volta ao botão quando este se libera ou, se o botão segue desabilitado, passa ao controle seguinte (`focusNear`).
 */
export function UiButton({
  variant = 'secondary',
  size = 'md',
  type = 'button',
  loading = false,
  disabled = false,
  className,
  children,
  ...rest
}: ComponentPropsWithoutRef<'button'> & {
  variant?: 'primary' | 'tonal' | 'secondary' | 'secondary-danger' | 'ghost' | 'text' | 'danger';
  size?: 'sm' | 'md';
  loading?: boolean;
}) {
  const root = useRef<HTMLButtonElement>(null);
  const blocked = disabled || loading;
  const was = useRef(false);
  /** O botão tinha o foco quando ficou indisponível. */
  const lost = useRef(false);
  /** Desabilitado (sem `loading`): o controle vizinho que guardou o foco enquanto isso. */
  const parked = useRef<HTMLElement | null>(null);
  // Antes de aparecer indisponível: o botão ainda é o elemento focado.
  if (blocked && !was.current && root.current && root.current === document.activeElement) {
    lost.current = true;
    parked.current = null;
  }
  was.current = blocked;

  useLayoutEffect(() => {
    const el = root.current;
    if (!lost.current || !el) return;
    const forget = () => {
      lost.current = false;
      parked.current = null;
    };
    const active = document.activeElement;
    const free = !active || active === document.body || active === el || active === parked.current;
    if (!disabled && !loading) {
      if (free) el.focus({ preventScroll: true });
      return forget();
    }
    if (loading || parked.current) return; // gravando: espera a resposta
    if (!free) return forget();
    focusNear(el);
    const near = document.activeElement;
    if (!(near instanceof HTMLElement) || near === document.body) return forget();
    parked.current = near;
    // A pessoa seguiu para outro lugar: o botão não puxa mais o foco de volta.
    near.addEventListener('focusout', forget, { once: true });
  }, [disabled, loading]);

  return (
    <button
      {...rest}
      ref={root}
      type={type}
      className={cx(
        'ods-button',
        `ods-button--${variant}`,
        `ods-button--${size}`,
        size === 'sm' && 'ods-hit',
        className,
      )}
      disabled={blocked}
      aria-busy={loading || undefined}
    >
      {loading && <UiSpinner size="sm" />}
      {children}
    </button>
  );
}
