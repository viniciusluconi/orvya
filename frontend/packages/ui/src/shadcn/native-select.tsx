import * as React from 'react';
import { ChevronDownIcon, PlusIcon } from '@orvya/ui/icons';
import { cn } from 'cn';
import { OptionSearch } from './option-search';
import { Popover, PopoverAnchor, PopoverContent } from './popover';

type NativeSelectProps = Omit<React.ComponentProps<'select'>, 'size'> & {
  size?: 'sm';
  leadingIcon?: React.ReactNode;
  /** `false` mantém a pesquisa; `true` fecha e devolve o foco; `void` pode abrir outro diálogo. */
  onCreate?: (term: string) => boolean | void | Promise<boolean | void>;
  createLabel?: string;
};

const NONE = -1;
const CREATE = -2; // A ação nunca é uma opção do <select> nem um valor enviado ao servidor.
const normalize = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').trim().toLocaleLowerCase('pt-BR');
const moveKeys = ['ArrowUp', 'ArrowDown', 'Home', 'End'];
const readChoices = (control: HTMLSelectElement | null) => Array.from(control?.options ?? [], (option, index) => ({
  index, label: option.label, value: option.value, hidden: option.hidden,
  disabled: option.disabled || !!option.closest('optgroup')?.disabled, group: option.closest('optgroup')?.label,
})).filter(choice => !choice.hidden);

function move(key: string, current: number, indices: number[]) {
  if (!indices.length) return NONE;
  if (key === 'Home') return indices[0];
  if (key === 'End') return indices[indices.length - 1];
  const index = indices.indexOf(current) + (key === 'ArrowUp' ? -1 : 1);
  return indices[Math.max(0, Math.min(indices.length - 1, index))];
}

/** Um único controle visível e registrável. O popover filtra pelo rótulo; a seleção usa o índice original no select. */
function NativeSelect({ className, size = 'sm', ref, children, leadingIcon, onCreate, createLabel = 'Cadastrar novo', onChange, onKeyDown, onPointerDown, onMouseDown, onClick, onBlur, ...props }: NativeSelectProps) {
  const control = React.useRef<HTMLSelectElement>(null);
  React.useImperativeHandle(ref, () => control.current!, []);
  const list = React.useRef<HTMLDivElement>(null);
  const searchInput = React.useRef<HTMLInputElement>(null);
  const typeahead = React.useRef({ term: '', at: 0 });
  const creationLock = React.useRef(false);
  const restoreFocus = React.useRef<'select' | 'search' | null>(null);
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [choices, setChoices] = React.useState<ReturnType<typeof readChoices>>([]);
  const [active, setActive] = React.useState(NONE);
  const [query, setQuery] = React.useState('');
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState('');
  const term = normalize(query);
  const visible = choices.filter(choice => normalize(choice.label).includes(term));
  const indices = visible.filter(choice => !choice.disabled).map(choice => choice.index);
  if (onCreate) indices.push(CREATE);
  const current = indices.includes(active) ? active : indices[0] ?? NONE;
  const optionId = (index: number) => `${id}-${index === CREATE ? 'create' : index}`;
  const activeId = open && current !== NONE ? optionId(current) : undefined;

  React.useLayoutEffect(() => {
    if (!open) { setQuery(''); setCreateError(''); return; }
    if (props.disabled) { setOpen(false); return; }
    setChoices(readChoices(control.current));
    setActive(control.current?.selectedIndex ?? NONE);
  }, [open, children, props.value, props.disabled]);
  React.useEffect(() => { if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' }); }, [activeId]);
  React.useLayoutEffect(() => {
    if (!creating && restoreFocus.current) {
      (restoreFocus.current === 'search' ? searchInput : control).current?.focus({ preventScroll: true });
      restoreFocus.current = null;
    }
  });

  const create = async () => {
    if (!onCreate || creationLock.current || props.disabled) return;
    creationLock.current = true;
    setCreateError('');
    // Se onCreate abrir outro diálogo, este é o disparador que existirá ao fechá-lo, não a opção no portal.
    control.current?.focus({ preventScroll: true });
    try {
      const request = onCreate(query.trim());
      if (request instanceof Promise) { searchInput.current?.focus(); setCreating(true); }
      const result = await request;
      if (result === false) searchInput.current?.focus();
      else {
        if (result === true && list.current) restoreFocus.current = 'select';
        setOpen(false);
      }
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Não foi possível cadastrar. Tente novamente.');
      restoreFocus.current = 'search';
    } finally { creationLock.current = false; setCreating(false); }
  };
  const choose = (index: number) => {
    if (creationLock.current || props.disabled) return;
    if (index === CREATE) { void create(); return; }
    const element = control.current;
    const option = element?.options[index];
    if (!element || !option || option.hidden || option.disabled || option.closest('optgroup')?.disabled) return;
    if (element.selectedIndex !== index) {
      element.selectedIndex = index;
      element.dispatchEvent(new Event('change', { bubbles: true }));
    }
    setOpen(false);
    element.focus({ preventScroll: true });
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
            disabled={props.disabled || creating}
            aria-busy={creating || props['aria-busy']}
            data-slot="native-select"
            data-size={size}
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            aria-activedescendant={activeId}
            className={cn('h-(--control-h-md) w-full min-w-0 appearance-none rounded-control-md border border-input bg-background py-1 pr-8 pl-3 text-sm transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:cursor-not-allowed aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 dark:bg-muted dark:hover:bg-filter-hover dark:aria-invalid:border-destructive dark:aria-invalid:ring-destructive/40', leadingIcon && 'pl-9')}
            onChange={(event) => { onChange?.(event); if (open) setActive(event.currentTarget.selectedIndex); }}
            onPointerDown={(event) => {
              onPointerDown?.(event);
              if (event.defaultPrevented || event.button !== 0 || props.disabled) return;
              event.preventDefault();
              event.currentTarget.focus({ preventScroll: true });
              setOpen((value) => !value);
            }}
            onMouseDown={(event) => { onMouseDown?.(event); event.preventDefault(); }}
            onClick={(event) => {
              onClick?.(event);
              const activate = !event.defaultPrevented && event.detail === 0 && !props.disabled;
              event.preventDefault();
              if (activate) { event.currentTarget.focus({ preventScroll: true }); setOpen((value) => !value); }
            }}
            onBlur={(event) => { if (!list.current?.contains(event.relatedTarget as Node)) { onBlur?.(event); setOpen(false); } }}
            onKeyDown={(event) => {
              onKeyDown?.(event);
              if (event.defaultPrevented) return;
              if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); return; }
              if (event.key === 'Tab') { setOpen(false); return; }
              if (['Enter', ' ', 'F4'].includes(event.key) || (event.altKey && event.key === 'ArrowDown')) {
                event.preventDefault();
                if (open && event.key !== 'F4') choose(current); else setOpen((value) => !value);
                return;
              }
              if (moveKeys.includes(event.key)) {
                event.preventDefault();
                if (open) setActive(move(event.key, current, indices));
                else choose(move(event.key, event.currentTarget.selectedIndex, readChoices(control.current).filter(choice => !choice.disabled).map(choice => choice.index)));
                return;
              }
              if (open && event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
                event.preventDefault();
                const now = Date.now();
                const prefix = now - typeahead.current.at < 700 ? typeahead.current.term + event.key : event.key;
                typeahead.current = { term: prefix, at: now };
                const next = visible.find(choice => !choice.disabled && normalize(choice.label).startsWith(normalize(prefix)));
                if (next) setActive(next.index);
              }
            }}
          >
            {hiddenChoices(children)}
          </select>
        </PopoverAnchor>
        {leadingIcon && <span aria-hidden data-slot="select-leading-icon" className="pointer-events-none absolute top-1/2 left-2.5 flex -translate-y-1/2 text-muted-foreground [&_svg]:size-(--icon-sm)">{leadingIcon}</span>}
        <ChevronDownIcon className="pointer-events-none absolute top-1/2 right-2.5 size-(--icon-sm) -translate-y-1/2 text-muted-foreground select-none" aria-hidden data-slot="native-select-icon" />
      </div>
      <PopoverContent
        ref={list}
        data-field-options=""
        data-popover=""
        data-overlay-layer={open ? '' : undefined}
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
        <OptionSearch ref={searchInput} listId={id} activeId={activeId} value={query} readOnly={creating}
          aria-describedby={createError ? `${id}-error` : undefined}
          onChange={(event) => { setQuery(event.target.value); setActive(NONE); setCreateError(''); }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (moveKeys.includes(event.key)) { event.preventDefault(); setActive(move(event.key, current, indices)); }
            else if (event.key === 'Enter') { event.preventDefault(); choose(current); }
            else if (event.key === 'Tab') { setOpen(false); control.current?.focus(); }
          }} />
        <div id={id} role="listbox" className="field-options-list" aria-busy={creating || undefined} aria-labelledby={props['aria-labelledby']} aria-label={props['aria-label'] ? `Opções: ${props['aria-label']}` : 'Opções'}>
          {visible.map((choice, position) => <React.Fragment key={`${choice.value}-${choice.index}`}>
            {choice.group && choice.group !== visible[position - 1]?.group && <div role="presentation" className="px-2 py-1.5 text-xs text-muted-foreground">{choice.group}</div>}
            <div id={optionId(choice.index)} role="option" aria-selected={control.current?.selectedIndex === choice.index}
              aria-disabled={choice.disabled || creating || undefined} data-active={current === choice.index || undefined}
              className="field-option aria-disabled:pointer-events-none aria-disabled:opacity-50"
              onPointerMove={() => { if (!choice.disabled && !creating) setActive(choice.index); }}
              onMouseDown={(event) => event.preventDefault()} onClick={() => choose(choice.index)}>{choice.label}</div>
          </React.Fragment>)}
          {!visible.length && <div className="px-5 py-3 text-sm text-muted-foreground">Nenhuma opção encontrada</div>}
          {onCreate && <div id={optionId(CREATE)} role="option" aria-selected={false} aria-disabled={creating || undefined}
            data-active={current === CREATE || undefined} data-field-create="" className="field-option sticky bottom-0 gap-2 bg-accent text-accent-foreground"
            onPointerMove={() => setActive(CREATE)} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(CREATE)}>
            <PlusIcon aria-hidden className="size-(--icon-sm) shrink-0" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{creating ? 'Cadastrando…' : <>{createLabel}{!visible.length && query.trim() ? ` “${query.trim()}”` : ''}</>}</span>
          </div>}
        </div>
        {createError && <p role="alert" id={`${id}-error`} className="m-0 px-3 py-2 text-sm text-destructive">{createError}</p>}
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
