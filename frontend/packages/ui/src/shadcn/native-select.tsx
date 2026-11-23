import * as React from 'react';
import { flushSync } from 'react-dom';
import { ChevronDownIcon, PlusIcon } from '@orvya/ui/icons';
import { cn } from 'cn';
import { OptionSearch, normalizeOption } from './option-search';
import { Select, SelectSearchContent, SelectSearchItem, SelectTrigger } from './select';

type NativeSelectProps = Omit<React.ComponentProps<'select'>, 'size'> & {
  size?: 'sm';
  leadingIcon?: React.ReactNode;
  /** `false` mantém a pesquisa; `true` fecha e devolve o foco; `void` pode abrir outro diálogo. */
  onCreate?: (term: string) => boolean | void | Promise<boolean | void>;
  createLabel?: string;
};

const NONE = -1;
const CREATE = -2; // A ação nunca é uma opção do <select> nem um valor enviado ao servidor.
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

/** Um único controle visível e registrável. O Select do shadcn filtra pelo rótulo e mantém o índice original para o formulário. */
function NativeSelect({ className, size = 'sm', ref, children, leadingIcon, onCreate, createLabel = 'Cadastrar novo', onChange, onKeyDown, onPointerDown, onMouseDown, onClick, onBlur, ...props }: NativeSelectProps) {
  const control = React.useRef<HTMLSelectElement>(null);
  React.useImperativeHandle(ref, () => control.current!, []);
  const searchInput = React.useRef<HTMLInputElement>(null);
  const creationLock = React.useRef(false);
  const restoreFocus = React.useRef(false);
  // Aberto pelo toque: a lista aparece sem focar a pesquisa, para o teclado virtual não subir em todo seletor.
  const openedByTouch = React.useRef(false);
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [choices, setChoices] = React.useState<ReturnType<typeof readChoices>>([]);
  const [active, setActive] = React.useState(NONE);
  const [query, setQuery] = React.useState('');
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState('');
  const term = normalizeOption(query);
  const visible = choices.filter(choice => normalizeOption(choice.label).includes(term));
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
      control.current?.focus({ preventScroll: true });
      restoreFocus.current = false;
    }
  });

  const create = async () => {
    if (!onCreate || creationLock.current || props.disabled) return;
    creationLock.current = true;
    // O diálogo de cadastro pode abrir no próprio callback. Entregue o foco ao controle que continuará montado.
    flushSync(() => setOpen(false));
    control.current?.focus({ preventScroll: true });
    try {
      const request = onCreate(query.trim());
      if (request instanceof Promise) setCreating(true);
      const result = await request;
      if (result === false) { setQuery(query); setOpen(true); }
      else if (result === true) restoreFocus.current = true;
    } catch (error) {
      setQuery(query);
      setOpen(true);
      setCreateError(error instanceof Error ? error.message : 'Não foi possível cadastrar. Tente novamente.');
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
    restoreFocus.current = true;
    setOpen(false);
    element.focus({ preventScroll: true });
  };
  const icons = <>
    {leadingIcon && <span aria-hidden data-slot="select-leading-icon" className="pointer-events-none absolute top-1/2 left-2.5 flex -translate-y-1/2 text-muted-foreground [&_svg]:size-(--icon-sm)">{leadingIcon}</span>}
    <ChevronDownIcon className="pointer-events-none absolute top-1/2 right-2.5 size-(--icon-sm) -translate-y-1/2 text-muted-foreground" aria-hidden data-slot="native-select-icon" />
  </>;
  const close = () => { restoreFocus.current = true; setOpen(false); };
  return (
    <Select externalFormControl open={open} onOpenChange={next => next ? setOpen(true) : close()} value={String(control.current?.selectedIndex ?? NONE)} disabled={props.disabled}>
      <div className={cn('group/native-select relative w-fit has-[select:disabled]:opacity-50', className)} data-slot="native-select-wrapper" data-field-picker="" data-open={open || undefined} data-size={size}>
        <SelectTrigger asChild>
          <select
            {...props}
            ref={control}
            id={open ? undefined : props.id}
            aria-hidden={open || props['aria-hidden']}
            tabIndex={open ? -1 : props.tabIndex}
            disabled={props.disabled || creating}
            aria-busy={creating || props['aria-busy']}
            data-field-frame=""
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
              openedByTouch.current = event.pointerType === 'touch';
              event.currentTarget.focus({ preventScroll: true });
              setOpen((value) => !value);
            }}
            onMouseDown={(event) => { onMouseDown?.(event); event.preventDefault(); }}
            onClick={(event) => {
              onClick?.(event);
              const activate = !event.defaultPrevented && event.detail === 0 && !props.disabled;
              event.preventDefault();
              if (activate) { openedByTouch.current = false; event.currentTarget.focus({ preventScroll: true }); setOpen((value) => !value); }
            }}
            onBlur={(event) => { if (!open) onBlur?.(event); }}
            onKeyDown={(event) => {
              onKeyDown?.(event);
              if (event.defaultPrevented) return;
              // Cadastro em andamento: o seletor fica desabilitado e o teclado não reabre a lista (nem cadastra de novo).
              if (creating) { if (event.key !== 'Tab') event.preventDefault(); return; }
              if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); return; }
              if (event.key === 'Tab') { setOpen(false); return; }
              if (['Enter', ' ', 'F4'].includes(event.key) || (event.altKey && event.key === 'ArrowDown')) {
                event.preventDefault();
                openedByTouch.current = false;
                if (open && event.key !== 'F4') choose(current); else setOpen((value) => !value);
                return;
              }
              if (moveKeys.includes(event.key)) {
                event.preventDefault();
                if (open) setActive(move(event.key, current, indices));
                else choose(move(event.key, event.currentTarget.selectedIndex, readChoices(control.current).filter(choice => !choice.disabled).map(choice => choice.index)));
                return;
              }
              if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
                event.preventDefault();
                openedByTouch.current = false;
                setQuery(event.key);
                setOpen(true);
              }
            }}
          >
            {children}
          </select>
        </SelectTrigger>
        {icons}
      </div>
      {open && <SelectSearchContent trigger={control} search={searchInput} onClose={close} invalid={props['aria-invalid']} focusSearch={!openedByTouch.current}
        listProps={{ id, 'aria-busy': creating || undefined, 'aria-labelledby': props['aria-labelledby'], 'aria-label': props['aria-label'] ? `Opções: ${props['aria-label']}` : 'Opções' }}
        editor={<>
            <OptionSearch
              id={props.id} aria-label={props['aria-label']} aria-labelledby={props['aria-labelledby']}
              aria-invalid={props['aria-invalid']} aria-required={props['aria-required']} aria-expanded
              placeholder={control.current?.selectedOptions[0]?.label}
              className={cn('pr-8', leadingIcon && 'pl-9')}
              ref={searchInput} autoFocus={!openedByTouch.current} listId={id} activeId={activeId} value={query} readOnly={creating}
              aria-describedby={[props['aria-describedby'], createError && `${id}-error`].filter(Boolean).join(' ') || undefined}
              onChange={(event) => { setQuery(event.target.value); setActive(NONE); setCreateError(''); }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (query && (event.key === 'Home' || event.key === 'End')) return;
                if (moveKeys.includes(event.key)) { event.preventDefault(); setActive(move(event.key, current, indices)); }
                else if (event.key === 'Enter') { event.preventDefault(); choose(current); }
                else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); restoreFocus.current = true; setOpen(false); }
              }} />
            {icons}
            <button type="button" tabIndex={-1} aria-label="Fechar opções" className="absolute inset-y-0 right-0 w-8" onMouseDown={event => event.preventDefault()} onClick={close} />
        </>}>
          {visible.map((choice, position) => <React.Fragment key={`${choice.value}-${choice.index}`}>
            {choice.group && choice.group !== visible[position - 1]?.group && <div role="presentation" className="px-2 py-1.5 text-xs text-muted-foreground">{choice.group}</div>}
            <SelectSearchItem id={optionId(choice.index)} value={String(choice.index)} active={current === choice.index}
              disabled={choice.disabled || creating} aria-selected={control.current?.selectedIndex === choice.index}
              onHighlight={() => setActive(choice.index)} onChoose={() => choose(choice.index)}>
              {choice.label}
            </SelectSearchItem>
          </React.Fragment>)}
          {!visible.length && <div className="px-5 py-3 text-sm text-muted-foreground">Nenhuma opção encontrada</div>}
          {onCreate && <SelectSearchItem id={optionId(CREATE)} value={String(CREATE)} active={current === CREATE} disabled={creating}
            aria-selected={false} data-field-create="" className="sticky bottom-0 bg-accent text-accent-foreground"
            onHighlight={() => setActive(CREATE)} onChoose={() => choose(CREATE)}>
            <PlusIcon aria-hidden className="size-(--icon-sm) shrink-0" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{creating ? 'Cadastrando…' : <>{createLabel}{!visible.length && query.trim() ? ` “${query.trim()}”` : ''}</>}</span>
          </SelectSearchItem>}
        {createError && <p role="alert" id={`${id}-error`} className="m-0 px-3 py-2 text-sm text-destructive">{createError}</p>}
      </SelectSearchContent>}
    </Select>
  );
}

function NativeSelectOption(props: React.ComponentProps<'option'>) {
  return <option data-slot="native-select-option" {...props} />;
}
function NativeSelectOptGroup(props: React.ComponentProps<'optgroup'>) {
  return <optgroup data-slot="native-select-optgroup" {...props} />;
}
export { NativeSelect, NativeSelectOptGroup, NativeSelectOption };
