import { useEffect, useId, useRef, useState, type InputHTMLAttributes } from 'react';
import { Search, X } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
import { Button } from '@orvya/ui/shadcn/button';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@orvya/ui/shadcn/input-group';

export const SEARCH_PLACEHOLDER = 'Pesquise algo...';

/** Busca que expande o botão e mantém o campo montado durante a animação de fechamento. */
export function ExpandableSearch({ value, onChange, onClear, inputLabel, placeholder = SEARCH_PLACEHOLDER, className, onKeyDown, disabled, ...inputProps }: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string;
  onChange: (value: string) => void;
  inputLabel: string;
  placeholder?: string;
  onClear?: () => void;
}) {
  const [open, setOpen] = useState(() => !!value);
  const id = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);
  const pinned = useRef(false);
  const hovered = useRef(false);
  const restoreFocus = useRef(false);

  useEffect(() => { if (value) setOpen(true); }, [value]);

  const expand = (pin = false) => {
    if (disabled) return;
    if (pin) pinned.current = true;
    setOpen(true);
  };

  useEffect(() => {
    if (open && !wasOpen.current) input.current?.focus({ preventScroll: true });
    else if (!open && wasOpen.current && restoreFocus.current) trigger.current?.focus({ preventScroll: true });
    restoreFocus.current = false;
    wasOpen.current = open;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (anchor.current?.contains(event.target as Node)) return;
      pinned.current = false;
      restoreFocus.current = false;
      setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  const close = () => {
    pinned.current = false;
    restoreFocus.current = true;
    if (field.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    if (onClear) onClear();
    else onChange('');
    setOpen(false);
  };

  return (
    <div
      ref={anchor}
      data-slot="expandable-search"
      data-state={open ? 'open' : 'closed'}
      onMouseEnter={() => { hovered.current = true; expand(); }}
      onMouseLeave={() => {
        hovered.current = false;
        if (pinned.current) return;
        restoreFocus.current = !!anchor.current?.contains(document.activeElement);
        setOpen(false);
      }}
      onPointerDown={(event) => {
        if (disabled || (event.target as HTMLElement).closest('[data-search-clear]')) return;
        pinned.current = true;
      }}
      className={cn(
        'relative h-9 max-w-full flex-none transition-[width] duration-150 ease-out motion-reduce:transition-none',
        open ? 'w-(--size-search-expanded-w)' : 'w-9',
        className,
      )}
    >
      <Button
        ref={trigger}
        type="button"
        variant="filter"
        size="icon"
        disabled={disabled}
        aria-label="Pesquisar"
        className={cn('absolute top-0 left-0 transition-opacity duration-100 ease-out motion-reduce:transition-none', open && 'pointer-events-none opacity-0')}
        aria-expanded={open}
        aria-controls={id}
        aria-hidden={open}
        tabIndex={open ? -1 : 0}
        onClick={() => { trigger.current?.blur(); expand(true); }}
      >
        <Search className="size-[18px]!" aria-hidden />
      </Button>
      <div
        ref={field}
        id={id}
        className={cn(
          'absolute inset-0 h-9 w-full transition-opacity duration-150 ease-out motion-reduce:transition-none',
          open ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
        aria-hidden={!open}
        {...(!open ? { inert: true } : {})}
      >
        <InputGroup className="border-border bg-border [--focus-shadow:none] dark:bg-border">
          <InputGroupAddon>
            <Search className="size-[18px]!" aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            {...inputProps}
            ref={input}
            disabled={disabled}
            aria-label={inputLabel}
            placeholder={placeholder}
            value={value}
            onChange={(event) => {
              const next = event.target.value;
              pinned.current = next.length > 0;
              onChange(next);
              if (!next && !hovered.current) {
                restoreFocus.current = true;
                setOpen(false);
              }
            }}
            onKeyDown={(event) => {
              onKeyDown?.(event);
              if (event.defaultPrevented) return;
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                close();
              }
            }}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupButton data-search-clear type="button" size="icon-xs" aria-label="Limpar busca" disabled={disabled} onClick={close}>
              <X aria-hidden />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </div>
    </div>
  );
}
