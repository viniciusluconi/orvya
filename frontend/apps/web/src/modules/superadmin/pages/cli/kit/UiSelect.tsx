import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { ArrowDropDown } from '../icons';
import { fieldDescription, UiField } from './fields';
import { anchoredPosition } from './popover';
import { scopeRoot } from './scope';

/**
 * Seleção de uma opção (combobox com lista própria, no lugar do <select> nativo): rótulo e ajuda pelo UiField, teclado
 * completo (↑ ↓ Home End, Enter, Esc, digitar a primeira letra) e a lista na janela em que está, sem ser cortada por ela.
 */
export function UiSelect<T extends string | number>({
  label,
  help,
  options,
  value,
  onChange,
}: {
  label: string;
  help?: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const triggerId = `sel-${useId()}`;
  const listId = `${triggerId}-list`;
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef<{ text: string; timer?: ReturnType<typeof setTimeout> }>({ text: '' });
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [active, setActive] = useState(-1);
  const [position, setPosition] = useState<CSSProperties>({});
  const open = target !== null;

  const place = useCallback(() => {
    if (trigger.current && list.current)
      setPosition(anchoredPosition(trigger.current, list.current, { width: 'trigger', maxHeight: 320 }));
  }, []);
  const show = () => {
    if (open) return;
    setPosition({ visibility: 'hidden' });
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.value === value),
      ),
    );
    setTarget(trigger.current?.closest<HTMLElement>('[role="dialog"]') ?? scopeRoot());
  };
  const hide = (focus = false) => {
    setTarget(null);
    if (focus) trigger.current?.focus();
  };
  const choose = (o: { value: T } | undefined) => {
    if (!o) return;
    hide(true);
    if (o.value !== value) onChange(o.value);
  };

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);
  useLayoutEffect(() => {
    if (open)
      list.current
        ?.querySelector<HTMLElement>(`[data-idx="${active}"]`)
        ?.scrollIntoView({ block: 'nearest' });
  }, [open, active, position]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      const node = e.target as Node;
      if (!trigger.current?.contains(node) && !list.current?.contains(node)) setTarget(null);
    };
    const scroll = (e: Event) => {
      if (!list.current?.contains(e.target as Node)) place();
    };
    document.addEventListener('mousedown', outside);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('mousedown', outside);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', place);
    };
  }, [open, place]);
  useEffect(() => {
    const held = typed.current;
    return () => clearTimeout(held.timer);
  }, []);

  const typeAhead = (character: string) => {
    const held = typed.current;
    held.text += character.toLowerCase();
    clearTimeout(held.timer);
    held.timer = setTimeout(() => (held.text = ''), 600);
    const index = options.findIndex((o) => o.label.toLowerCase().startsWith(held.text));
    if (index < 0) return;
    if (open) setActive(index);
    else choose(options[index]);
  };
  const onKey = (e: KeyboardEvent) => {
    const last = options.length - 1;
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        e.preventDefault();
        if (!open) return show();
        return setActive(Math.max(0, Math.min(last, active + (e.key === 'ArrowDown' ? 1 : -1))));
      case 'Home':
      case 'End':
        if (!open) return;
        e.preventDefault();
        return setActive(e.key === 'Home' ? 0 : last);
      case 'Enter':
      case ' ':
        e.preventDefault();
        if (open && active >= 0) choose(options[active]);
        else show();
        return;
      case 'Escape':
        if (!open) return;
        e.preventDefault();
        e.stopPropagation();
        return hide(true);
      case 'Tab':
        return hide();
      default:
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) typeAhead(e.key);
    }
  };

  return (
    <UiField label={label} help={help} htmlFor={triggerId}>
      <button
        id={triggerId}
        ref={trigger}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined}
        aria-describedby={fieldDescription(triggerId, null, help)}
        className="flex min-w-0 items-center gap-2 text-left ods-field ods-select-control w-full"
        onClick={() => (open ? hide() : show())}
        onKeyDown={onKey}
      >
        <span className="min-w-0 flex-1 truncate">{options.find((o) => o.value === value)?.label ?? ''}</span>
        <span className="ods-select-arrow">
          <ArrowDropDown size={24} aria-hidden="true" />
        </span>
      </button>
      {target &&
        createPortal(
          <ul
            id={listId}
            ref={list}
            role="listbox"
            aria-label={label}
            className="ods-menu ods-choice-menu ods-select-list"
            style={position}
          >
            {options.map((o, i) => (
              <li
                key={o.value}
                id={`${listId}-${i}`}
                data-idx={i}
                role="option"
                aria-selected={o.value === value}
                className="ods-menu-item"
                data-active={i === active ? 'true' : undefined}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(o)}
              >
                {o.label}
              </li>
            ))}
          </ul>,
          target,
        )}
    </UiField>
  );
}
