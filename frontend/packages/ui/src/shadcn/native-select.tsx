import * as React from 'react';
import { ChevronDownIcon } from '@orvya/ui/icons';
import { cn } from 'cn';
import { Popover, PopoverAnchor, PopoverContent } from './popover';

type NativeSelectProps = Omit<React.ComponentProps<'select'>, 'size'> & {
  size?: 'sm' | 'default';
};
type Choice = { value: string; label: string; disabled: boolean; group?: string };

/** Mantém o select e sua API de formulário; a lista aberta usa o mesmo popover dos demais controles. */
function NativeSelect({ className, size = 'default', ref, children, onChange, onKeyDown, onPointerDown, onMouseDown, onClick, onBlur, ...props }: NativeSelectProps) {
  const control = React.useRef<HTMLSelectElement>(null);
  React.useImperativeHandle(ref, () => control.current!, []);
  const list = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [choices, setChoices] = React.useState<Choice[]>([]);
  const [active, setActive] = React.useState(-1);
  const searchInput = React.useRef<HTMLInputElement>(null);
  const [query, setQuery] = React.useState('');
  const normalize = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
  const visible = choices.map((choice, index) => ({ choice, index })).filter(({ choice }) => normalize(choice.label).includes(normalize(query)));
  React.useEffect(() => { if (!open) setQuery(''); }, [open]);
  const search = React.useRef({ term: '', at: 0 });
  const readChoices = () => Array.from(control.current?.options ?? []).map((option) => ({
    value: option.value,
    label: option.label,
    disabled: option.disabled || !!option.closest('optgroup')?.disabled,
    group: option.closest('optgroup')?.label,
  }));
  React.useLayoutEffect(() => {
    if (!open) return;
    if (props.disabled) { setOpen(false); return; }
    const next = readChoices();
    setChoices(next);
    const selected = control.current?.selectedIndex ?? -1;
    setActive(next[selected] && !next[selected].disabled ? selected : next.findIndex((option) => !option.disabled));
  }, [open, children, props.value, props.disabled]);
  React.useEffect(() => {
    if (open && active >= 0) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active, id]);

  const choose = (index: number) => {
    const element = control.current;
    if (!element || index < 0 || !element.options[index] || element.options[index]?.disabled || element.options[index]?.closest('optgroup')?.disabled) return;
    if (element.selectedIndex !== index) {
      element.selectedIndex = index;
      element.dispatchEvent(new Event('change', { bubbles: true }));
    }
    setOpen(false);
    element.focus({ preventScroll: true });
  };
  const move = (key: string, current: number, entries: Choice[]) => {
    const enabled = entries.map((choice, index) => choice.disabled ? -1 : index).filter((index) => index >= 0);
    if (!enabled.length) return -1;
    if (key === 'Home') return enabled[0];
    if (key === 'End') return enabled[enabled.length - 1];
    const index = enabled.indexOf(current);
    return enabled[Math.max(0, Math.min(enabled.length - 1, index + (key === 'ArrowUp' ? -1 : 1)))];
  };
  const hiddenChoices = (nodes: React.ReactNode): React.ReactNode => React.Children.map(nodes, (child) =>
    React.isValidElement<React.ComponentProps<'option'>>(child)
      ? React.cloneElement(child, { 'aria-hidden': open || undefined })
      : child,
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className={cn('group/native-select relative w-fit has-[select:disabled]:opacity-50', className)} data-slot="native-select-wrapper" data-field-picker="" data-open={open || undefined} data-size={size}>
        <PopoverAnchor asChild>
          <select
            {...props}
            ref={control}
            data-slot="native-select"
            data-size={size}
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
            className="h-9 w-full min-w-0 appearance-none rounded-control-md border border-input bg-background py-1 pr-8 pl-3 text-sm transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:cursor-not-allowed aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 data-[size=sm]:h-8 dark:bg-muted dark:hover:bg-filter-hover dark:aria-invalid:border-destructive dark:aria-invalid:ring-destructive/40"
            onChange={(event) => { onChange?.(event); if (open) setActive(event.currentTarget.selectedIndex); }}
            onPointerDown={(event) => {
              onPointerDown?.(event);
              if (event.defaultPrevented || event.button !== 0 || props.disabled) return;
              event.preventDefault();
              event.currentTarget.focus({ preventScroll: true });
              setOpen((current) => !current);
            }}
            onMouseDown={(event) => { onMouseDown?.(event); event.preventDefault(); }}
            onClick={(event) => {
              onClick?.(event);
              const activate = !event.defaultPrevented && event.detail === 0 && !props.disabled;
              event.preventDefault();
              if (activate) { event.currentTarget.focus({ preventScroll: true }); setOpen((current) => !current); }
            }}
            onBlur={(event) => { if (!list.current?.contains(event.relatedTarget as Node)) { onBlur?.(event); setOpen(false); } }}
            onKeyDown={(event) => {
              onKeyDown?.(event);
              if (event.defaultPrevented) return;
              if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); return; }
              if (event.key === 'Tab') { setOpen(false); return; }
              if (['Enter', ' ', 'F4'].includes(event.key) || (event.altKey && event.key === 'ArrowDown')) {
                event.preventDefault();
                if (open && event.key !== 'F4') choose(active); else setOpen((current) => !current);
                return;
              }
              if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
                event.preventDefault();
                const entries = open ? choices : readChoices();
                const next = move(event.key, open ? active : event.currentTarget.selectedIndex, entries);
                if (open) setActive(next); else choose(next);
                return;
              }
              if (open && event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
                event.preventDefault();
                const now = Date.now();
                const term = now - search.current.at < 700 ? search.current.term + event.key : event.key;
                search.current = { term, at: now };
                const normalize = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
                const next = choices.findIndex((choice) => !choice.disabled && normalize(choice.label).startsWith(normalize(term)));
                if (next >= 0) setActive(next);
              }
            }}
          >
            {hiddenChoices(children)}
          </select>
        </PopoverAnchor>
        <ChevronDownIcon className="pointer-events-none absolute top-1/2 right-2.5 size-5 -translate-y-1/2 text-muted-foreground select-none" aria-hidden data-slot="native-select-icon" />
      </div>
      <PopoverContent
        ref={list}
        data-field-options=""
        aria-label={props['aria-label'] ? `Opções: ${props['aria-label']}` : undefined}
        aria-labelledby={props['aria-labelledby']}
        align="start"
        sideOffset={0}
        collisionPadding={8}
        className="w-(--radix-popover-trigger-width) min-w-(--radix-popover-trigger-width) max-w-[calc(100vw-1rem)] max-h-[min(20rem,var(--radix-popover-content-available-height))] gap-0 overflow-hidden rounded-none p-0"
        onOpenAutoFocus={(event) => { event.preventDefault(); searchInput.current?.focus(); }}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => { event.preventDefault(); setOpen(false); control.current?.focus(); }}
        onInteractOutside={(event) => { if (control.current?.contains(event.target as Node)) event.preventDefault(); }}
      >
        {/* O foco fica na pesquisa: como combobox, ela aponta a opção destacada para o leitor de tela. */}
        <div className="field-options-search"><input ref={searchInput} role="combobox" aria-expanded="true" aria-controls={id} aria-autocomplete="list" aria-activedescendant={visible.some((entry) => entry.index === active) ? `${id}-${active}` : undefined} aria-label="Pesquisar opções" value={query} onChange={(event) => {
          setQuery(event.target.value);
          setActive(choices.findIndex((choice) => !choice.disabled && normalize(choice.label).includes(normalize(event.target.value))));
        }} onKeyDown={(event) => {
          if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            event.preventDefault();
            setActive(move(event.key, active, choices.map((choice, index) => ({ ...choice, disabled: choice.disabled || !visible.some((entry) => entry.index === index) }))));
          } else if (event.key === 'Enter') { event.preventDefault(); choose(active); }
          else if (event.key === 'Tab') { setOpen(false); control.current?.focus(); }
        }} /></div>
        <div id={id} role="listbox" className="field-options-list" aria-label={props['aria-label'] ? `Opções: ${props['aria-label']}` : 'Opções'}>
        {visible.map(({ choice, index }) => <React.Fragment key={`${choice.value}-${index}`}>
          {choice.group && choice.group !== choices[index - 1]?.group && <div role="presentation" className="px-2 py-1.5 text-xs text-muted-foreground">{choice.group}</div>}
          <div
            id={`${id}-${index}`}
            role="option"
            aria-selected={control.current?.selectedIndex === index}
            aria-disabled={choice.disabled || undefined}
            data-active={active === index || undefined}
            className="field-option aria-disabled:pointer-events-none aria-disabled:opacity-50"
            onPointerMove={() => { if (!choice.disabled) setActive(index); }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(index)}
          >
            {choice.label}

          </div>
        </React.Fragment>)}
        {!visible.length && <div className="px-5 py-3 text-sm text-muted-foreground">Nenhuma opção encontrada</div>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function NativeSelectOption(props: React.ComponentProps<'option'>) {
  return <option data-slot="native-select-option" {...props} />;
}
function NativeSelectOptGroup(props: React.ComponentProps<'optgroup'>) {
  return <optgroup data-slot="native-select-optgroup" {...props} />;
}
export { NativeSelect, NativeSelectOptGroup, NativeSelectOption };
