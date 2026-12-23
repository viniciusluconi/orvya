import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { createPortal } from 'react-dom';
import { Check } from '../icons';
import { anchoredPosition } from './popover';
import { scopeRoot } from './scope';

export interface MenuItem {
  label: string;
  action?: () => void;
  danger?: boolean;
  disabled?: boolean;
  divider?: boolean;
  hidden?: boolean;
  /** Opção que liga e desliga: true marcada, false desmarcada; undefined, item comum. */
  checked?: boolean;
  /** O atalho do teclado, à direita do texto. */
  hint?: string;
}

/**
 * Menu suspenso: ações da linha e menus das barras. O conteúdo é o gatilho (um botão); `label` é o nome do menu. Abre na janela
 * em que está (ou no fim da página), com posição fixa, e fica dentro da tela. Teclado: Enter ou ↓ no gatilho abre com o foco no
 * primeiro item, ↑ ↓ Home End andam entre os itens, Esc e Tab fecham e devolvem o foco ao gatilho, que recebe aria-haspopup e
 * aria-expanded sozinho.
 */
export function UiDropdown({
  items,
  align = 'right',
  label,
  style,
  children,
  ref,
}: {
  items: MenuItem[];
  align?: 'left' | 'right';
  label?: string;
  style?: CSSProperties;
  children: ReactNode;
  /** Para abrir sem o gatilho (botão direito do mouse). */
  ref?: Ref<{ show: () => void }>;
}) {
  const uid = useId();
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  /** O menu aberto: onde ele fica na página e em que item o foco começa. */
  const [open, setOpen] = useState<{ target: HTMLElement; focus: 'first' | 'last' | null } | null>(null);
  /** Posição fixa calculada a partir do gatilho: o menu não é cortado por containers com overflow. */
  const [position, setPosition] = useState<CSSProperties>({});

  const triggerEl = () =>
    root.current?.querySelector<HTMLElement>('button, a[href], [tabindex]:not([tabindex="-1"])') ?? null;
  const itemEls = () =>
    Array.from(menu.current?.querySelectorAll<HTMLElement>('[data-menu-item]:not(:disabled)') ?? []);
  const focusOption = (last = false) => {
    const list = itemEls();
    list[last ? list.length - 1 : 0]?.focus();
  };

  const show = useCallback((focus: 'first' | 'last' | null) => {
    setPosition({ top: '-9999px', left: '-9999px' });
    setOpen({ target: root.current?.closest<HTMLElement>('[role="dialog"]') ?? scopeRoot(), focus });
  }, []);
  useImperativeHandle(ref, () => ({ show: () => show('first') }), [show]);
  const close = (focusTrigger = false) => {
    setOpen(null);
    if (focusTrigger) triggerEl()?.focus();
  };

  useLayoutEffect(() => {
    if (!open || !root.current || !menu.current) return;
    setPosition(anchoredPosition(root.current, menu.current, { align, gap: 4 }));
    if (open.focus) focusOption(open.focus === 'last');
  }, [open, align]);

  useEffect(() => {
    const trigger = triggerEl();
    if (trigger && !trigger.hasAttribute('aria-haspopup')) trigger.setAttribute('aria-haspopup', 'menu');
    trigger?.setAttribute('aria-expanded', String(!!open));
    if (open) trigger?.setAttribute('aria-controls', uid);
    else trigger?.removeAttribute('aria-controls');
    if (!open) return;
    const outside = (e: Event) => {
      const target = e.target as Node;
      if (!root.current?.contains(target) && !menu.current?.contains(target)) setOpen(null);
    };
    const scroll = (e: Event) => {
      if (!menu.current?.contains(e.target as Node)) setOpen(null);
    };
    const resize = () => setOpen(null);
    document.addEventListener('mousedown', outside);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('mousedown', outside);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', resize);
    };
  }, [open, uid]);

  /** Clique no gatilho; aberto pelo teclado (Enter ou espaço, `detail` 0), o foco vai ao primeiro item. */
  const toggle = (e: MouseEvent) => {
    if (open) close();
    else show(e.detail === 0 ? 'first' : null);
  };
  const onTriggerKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && open) {
      e.stopPropagation();
      close(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (open) focusOption(e.key === 'ArrowUp');
      else show(e.key === 'ArrowUp' ? 'last' : 'first');
    } else if (e.key === 'Tab' && open) close();
  };
  const onMenuKey = (e: KeyboardEvent) => {
    const list = itemEls();
    const i = list.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => {
      e.preventDefault();
      list[(n + list.length) % list.length]?.focus();
    };
    switch (e.key) {
      case 'ArrowDown':
        return go(i + 1);
      case 'ArrowUp':
        return go(i < 0 ? -1 : i - 1);
      case 'Home':
        return go(0);
      case 'End':
        return go(-1);
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        return close(true);
      case 'Tab':
        // O Tab segue a ordem a partir do gatilho do menu.
        return close(true);
      default: {
        if (e.key.length !== 1 || !e.key.trim() || e.ctrlKey || e.metaKey || e.altKey) return;
        const typed = e.key.toLocaleLowerCase('pt-BR');
        const sequence = [...list.slice(i + 1), ...list.slice(0, i + 1)];
        const item = sequence.find((el) =>
          el.textContent?.trim().toLocaleLowerCase('pt-BR').startsWith(typed),
        );
        if (item) {
          e.preventDefault();
          item.focus();
        }
      }
    }
  };
  const run = (item: MenuItem) => {
    // O foco volta ao gatilho antes da ação: a janela que ela abrir devolve o foco a ele ao fechar.
    if (item.disabled) return;
    close(true);
    item.action?.();
  };
  const checkable = items.some((item) => item.checked !== undefined);

  return (
    <div ref={root} className="relative inline-block" style={style}>
      <div onClick={toggle} onKeyDown={onTriggerKey}>
        {children}
      </div>
      {open &&
        createPortal(
          <div
            id={uid}
            ref={menu}
            role="menu"
            aria-label={label}
            className="ods-menu ods-action-menu ods-menu-box"
            style={position}
            onKeyDown={onMenuKey}
          >
            {items.map((item, index) => {
              if (item.hidden) return null;
              if (item.divider) return <div key={index} className="ods-menu-divider" role="separator" />;
              return (
                <button
                  key={index}
                  type="button"
                  data-menu-item=""
                  tabIndex={-1}
                  role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                  aria-checked={item.checked}
                  disabled={item.disabled}
                  className="ods-menu-item"
                  data-danger={item.danger || undefined}
                  onClick={() => run(item)}
                >
                  {checkable && <span className="ods-menu-check">{item.checked && <Check size={20} />}</span>}
                  {item.label}
                  {item.hint && <span className="ods-menu-secondary">{item.hint}</span>}
                </button>
              );
            })}
          </div>,
          open.target,
        )}
    </div>
  );
}
