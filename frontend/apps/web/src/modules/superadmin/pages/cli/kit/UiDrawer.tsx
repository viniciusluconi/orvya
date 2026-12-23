import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from '../icons';
import { useDialogFocus, useDialogFoot, useFade } from './dialog';
import { cx, scopeRoot } from './scope';

/** Painel lateral modal à direita (no celular, a tela toda). Fecha no X, no Esc e no clique fora. */
export function UiDrawer({
  open,
  onClose,
  title,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  footer?: ReactNode;
  children?: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  const foot = useDialogFoot();
  const fade = useFade(open);
  const trapTab = useDialogFocus(panel, open);
  if (!fade.shown) return null;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    } else trapTab(e);
  };
  return createPortal(
    <div
      className={cx('ods-drawer-backdrop fixed inset-0 z-40', fade.className)}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <aside
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="ods-drawer"
        onKeyDown={onKey}
      >
        <header>
          <h2 className="ods-drawer-title">{title}</h2>
          <button type="button" className="ods-icon-button" aria-label="Fechar" onClick={onClose}>
            <X size={24} />
          </button>
        </header>
        <div className="ods-drawer-body">{children}</div>
        {footer && <footer ref={foot}>{footer}</footer>}
      </aside>
    </div>,
    scopeRoot(),
  );
}
