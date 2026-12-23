import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from '../icons';
import { useDialogFocus, useDialogFoot, useFade } from './dialog';
import { cx, scopeRoot } from './scope';

/** Folga em volta do campo focado ao rolar o corpo: a borda e o halo do foco (4 px) aparecem inteiros. */
const FIELD_MARGIN = 12;
const WIDTH = { sm: 'sm:max-w-md', md: 'sm:max-w-xl', lg: 'sm:max-w-3xl' } as const;

/**
 * Janela com título, conteúdo que rola e as ações à direita, sempre [Cancelar] [Principal] (no celular os botões empilham na
 * largura toda, a principal em cima, e a janela sobe da base da tela como folha). `dismissible` false: sem o X, o Esc e o clique
 * fora (enquanto algo é gravado). O foco entra na janela ao abrir, gira dentro dela e volta para quem abriu (useDialogFocus).
 * Com o teclado do celular aberto, a janela encolhe acima dele e rola até o campo focado aparecer inteiro.
 */
export function UiModal({
  open,
  onClose,
  title,
  size = 'md',
  dismissible = true,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  size?: keyof typeof WIDTH;
  dismissible?: boolean;
  footer?: ReactNode;
  children?: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const reveal = useRef<() => void>(() => undefined);
  const foot = useDialogFoot();
  const fade = useFade(open);
  const trapTab = useDialogFocus(panel, open);

  useEffect(() => {
    if (!open) return;
    let settle: ReturnType<typeof setTimeout> | undefined;
    /** Rola só a janela (nunca a página) até o campo focado caber inteiro nela. */
    const revealField = () => {
      const el = document.activeElement;
      const box =
        body.current && getComputedStyle(body.current).overflowY === 'visible' ? panel.current : body.current;
      if (!box || !(el instanceof HTMLElement) || !box.contains(el)) return;
      if (!el.matches('input, textarea, select, [contenteditable="true"]')) return;
      const r = el.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      if (r.bottom + FIELD_MARGIN > b.bottom)
        box.scrollTop += Math.max(
          0,
          Math.min(r.bottom + FIELD_MARGIN - b.bottom, r.top - FIELD_MARGIN - b.top),
        );
      else if (r.top - FIELD_MARGIN < b.top) box.scrollTop -= b.top - (r.top - FIELD_MARGIN);
    };
    /** Depois do foco e de cada mudança da área visível (o teclado subindo leva uns 300 ms), confere de novo. */
    const schedule = () => {
      requestAnimationFrame(revealField);
      clearTimeout(settle);
      settle = setTimeout(revealField, 350);
    };
    reveal.current = schedule;
    window.visualViewport?.addEventListener('resize', schedule);
    window.addEventListener('resize', schedule);
    return () => {
      reveal.current = () => undefined;
      clearTimeout(settle);
      window.visualViewport?.removeEventListener('resize', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [open]);

  if (!fade.shown) return null;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && dismissible) {
      e.stopPropagation();
      onClose();
    } else trapTab(e);
  };
  return createPortal(
    <div
      className={cx(
        'ods-modal-backdrop fixed inset-0 z-50 flex justify-center items-end sm:items-center sm:p-6',
        fade.className,
      )}
      onMouseDown={(e) => e.target === e.currentTarget && dismissible && onClose()}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cx('ods-modal max-h-[92dvh] sm:max-h-[90vh]', WIDTH[size])}
        onKeyDown={onKey}
      >
        <header>
          <h2 className="ods-modal-title">{title}</h2>
          {dismissible && (
            <div className="ods-modal-tools">
              <button
                type="button"
                className="ods-icon-button ods-modal-close"
                aria-label="Fechar"
                onClick={onClose}
              >
                <X size={24} />
              </button>
            </div>
          )}
        </header>
        <div ref={body} className="ods-modal-body" onFocus={() => reveal.current()}>
          {children}
        </div>
        {footer && <footer ref={foot}>{footer}</footer>}
      </div>
    </div>,
    scopeRoot(),
  );
}
