import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { IconButton, lockBodyScroll } from '@orvya/ui';
import { Menu } from '@orvya/ui/icons';
import { useIsMobile } from '@orvya/ui/hooks/use-mobile';
import './MobileNavigation.css';

export function useMobileMenu() {
  const mobile = useIsMobile();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!mobile) setOpen(false);
  }, [mobile]);
  return { mobile, open: mobile && open, setOpen };
}

export function MobileMenuButton({
  controls,
  open,
  onClick,
  label = 'Abrir menu',
  ...props
}: {
  controls: string;
  open: boolean;
  onClick: () => void;
  label?: string;
} & Pick<ComponentProps<typeof IconButton>, 'variant'>) {
  return (
    <IconButton
      {...props}
      id={`${controls}-trigger`}
      aria-controls={controls}
      aria-expanded={open}
      label={open ? 'Fechar menu' : label}
      onClick={onClick}
    >
      <Menu className="size-[16px]!" />
    </IconButton>
  );
}

export function MobileNavigation({
  id,
  label,
  open,
  onClose,
  children,
  sidebar,
}: {
  id: string;
  label: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  sidebar?: boolean;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const location = useLocation();
  useEffect(() => {
    close.current();
  }, [location.key]);

  useLayoutEffect(() => {
    if (!open) return;
    const trigger = document.getElementById(`${id}-trigger`);
    const header = trigger?.closest('header');
    const menu = panel.current;
    if (!header || !menu) return;
    // No escritório e no painel, o CSS já soma a altura do cabeçalho e a do aviso global.
    const position = () =>
      frame.current?.style.setProperty('--menu-top', `${header.getBoundingClientRect().bottom}px`);
    const observer = sidebar ? null : new ResizeObserver(position);
    if (observer) {
      position();
      observer.observe(header);
    }
    const unlock = lockBodyScroll();
    menu.scrollTop = 0;
    menu.focus({ preventScroll: true });
    const outside = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && !menu.contains(target) && !trigger?.contains(target)) close.current();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        trigger?.focus({ preventScroll: true });
        close.current();
      }
    };
    document.addEventListener('keydown', escape);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    return () => {
      observer?.disconnect();
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      unlock();
      if (menu.contains(document.activeElement)) trigger?.focus({ preventScroll: true });
    };
  }, [id, open, sidebar]);

  return (
    <div ref={frame} className="mobile-menu-frame" data-open={open} inert={!open} aria-hidden={!open}>
      <nav
        ref={panel}
        id={id}
        aria-label={label}
        tabIndex={-1}
        data-sidebar={sidebar ? 'sidebar' : undefined}
        className="mobile-menu-panel"
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest('a[href]')) onClose();
        }}
      >
        {children}
      </nav>
    </div>
  );
}
