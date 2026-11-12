import { forwardRef, useCallback, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type SelectHTMLAttributes } from 'react';
import { useCommandList } from '@orvya/ui/hooks/use-command-list';
import { Command, CommandItem, CommandList } from '@orvya/ui/shadcn/command';
import { ChevronDownIcon, PlusIcon } from '@orvya/ui/icons';
import { highlight } from './Autocomplete';
import { useFieldControl } from './fieldContext';
import { TextInput, type Option } from './Form';
import { Popover } from './Popover';

const normalize = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

type SearchableSelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> & {
  options: Option[];
  placeholder?: string;
  invalid?: boolean;
  /** Ação final da lista. Retorne false para manter a busca, ou true para fechar e devolver o foco ao campo. */
  onCreate?: (query: string) => Promise<boolean | void> | boolean | void;
  createLabel?: string;
};

/**
 * Lista fechada em que se pode digitar para filtrar ou escolher no dropdown. Mesma API do `Select`
 * (`register`, `value`/`onChange`, `options`, `placeholder`): um `<select>` nativo oculto guarda o
 * valor e dispara o `change`, então formulários, validação e `reset` continuam funcionando.
 */
export const SearchableSelect = forwardRef<HTMLSelectElement, SearchableSelectProps>(function SearchableSelect(
  { options, placeholder, invalid, id, className, style, disabled, onBlur, title, onCreate, createLabel = 'Cadastrar novo', ...rest },
  ref,
) {
  const native = useRef<HTMLSelectElement | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const setRef = useCallback((node: HTMLSelectElement | null) => {
    native.current = node;
    if (typeof ref === 'function') ref(node);
    else if (ref) ref.current = node;
  }, [ref]);
  const choices = useMemo(() => (placeholder === undefined ? options : [{ value: '', label: placeholder }, ...options.filter((o) => o.value !== '')]), [options, placeholder]);
  const [current, setCurrent] = useState<string>(() => String(rest.value ?? rest.defaultValue ?? ''));
  // `reset`/`setValue` do formulário mudam o select nativo sem evento: relê o valor a cada render.
  useLayoutEffect(() => {
    const value = native.current?.value ?? '';
    if (value !== current) setCurrent(value);
  });
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string>();
  const creationLock = useRef(false);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    if (!creating && restoreFocus.current) { restoreFocus.current = false; (open ? searchInput.current : input.current)?.focus({ preventScroll: true }); }
  });
  const selected = choices.find((o) => o.value === current);
  const items = useMemo(() => {
    const term = normalize(query.trim());
    return term ? options.filter((o) => normalize(o.label).includes(term)) : options;
  }, [options, query]);
  const total = items.length + (onCreate ? 1 : 0);
  const { listId, activeId, ref: commandListRef } = useCommandList(active, items);
  const aria = useFieldControl({ invalid, 'aria-label': rest['aria-label'], 'aria-labelledby': rest['aria-labelledby'], 'aria-describedby': rest['aria-describedby'] });

  const show = (next: boolean) => {
    if (creationLock.current) return;
    setOpen(next);
    setQuery('');
    setCreateError(undefined);
    setActive(Math.max(0, options.findIndex((o) => o.value === current)));
  };
  const choose = (option: Option | undefined) => {
    if (!option || option.disabled || !native.current || creationLock.current) return;
    native.current.value = option.value;
    // O React trata o `change` nativo do <select> como onChange (register ou controlado).
    native.current.dispatchEvent(new Event('change', { bubbles: true }));
    // O valor exibido é relido do select nativo: o React reaplica o valor confirmado pelo formulário.
    setOpen(false);
    setQuery('');
    input.current?.focus();
  };
  const create = async () => {
    if (!onCreate || disabled || creationLock.current) return;
    creationLock.current = true;
    setCreateError(undefined);
    try {
      const request = onCreate(query.trim());
      if (request instanceof Promise) setCreating(true);
      const result = await request;
      if (result !== false) { setOpen(false); setQuery(''); }
      restoreFocus.current = typeof result === 'boolean';
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Não foi possível cadastrar. Tente novamente.');
      restoreFocus.current = true;
    } finally { creationLock.current = false; setCreating(false); }
  };
  const blur = (event: FocusEvent<HTMLInputElement>) => {
    if (anchor.current?.contains(event.relatedTarget as Node)) return;
    onBlur?.({ ...event, target: native.current, currentTarget: native.current } as unknown as FocusEvent<HTMLSelectElement>);
  };

  const handleListKeyDown: import('react').KeyboardEventHandler<HTMLInputElement> = (event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (!open) { show(true); return; }
            setActive((value) => event.key === 'ArrowDown' ? Math.max(0, Math.min(value + 1, total - 1)) : Math.max(value - 1, 0));
          } else if (event.key === 'Enter' && open) {
            event.preventDefault();
            if (onCreate && active === items.length) void create();
            else choose(items[active]);
          } else if (event.key === 'Escape' && open) {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
            setQuery('');
            input.current?.focus();
          } else if (event.key === 'Tab') setOpen(false);
        };

  return (
    <div ref={anchor} data-slot="searchable-select" data-field-picker="" data-open={open || undefined} className="relative w-full min-w-0" style={style}>
      <select {...rest} ref={setRef} disabled={disabled || creating} hidden tabIndex={-1} aria-hidden>
        {choices.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
      </select>
      <TextInput
        ref={input}
        id={id}
        role="combobox"
        aria-label={rest['aria-label']}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && total ? activeId : undefined}
        aria-busy={creating || undefined}
        autoComplete="off"
        className={className}
        title={title}
        invalid={invalid}
        disabled={disabled || creating}
        value={selected && selected.value !== '' ? selected.label : ''}
        readOnly
        placeholder={placeholder ?? 'Selecione'}
        icon={<ChevronDownIcon className="size-4.5!" aria-hidden="true" />}
        iconLabel={open ? 'Fechar opções' : 'Mostrar opções'}
        onIconClick={disabled ? undefined : () => { show(!open); input.current?.focus(); }}
        onClick={() => { if (!open) show(true); }}
        onBlur={blur}
        onKeyDown={handleListKeyDown}
        {...aria}
      />
      {/* O foco vai para a pesquisa interna: ela também é combobox e aponta a opção destacada para o leitor de tela. */}
      <Popover variant="search" initialFocus={searchInput} anchor={anchor} open={open && !disabled} onClose={() => show(false)} matchWidth>
        <Command data-field-options="" shouldFilter={false} value={String(active)} onValueChange={(value) => setActive(Number(value))}>
          <div className="field-options-search"><input ref={searchInput} role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list" aria-activedescendant={total ? activeId : undefined} aria-label="Pesquisar opções" autoComplete="off" value={query} onChange={(event) => { setQuery(event.target.value); setCreateError(undefined); setActive(0); }} onKeyDown={(event) => { handleListKeyDown(event); if (['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key)) event.stopPropagation(); }} /></div>
          <CommandList ref={commandListRef} id={listId} role="listbox" tabIndex={-1} aria-label={rest['aria-label'] ?? 'Opções'} aria-busy={creating || undefined} className="py-1">
            {items.map((o, i) => (
              <CommandItem key={o.value} id={`${listId}-${i}`} value={String(i)} disabled={o.disabled} aria-selected={o.value === current}
                className="cursor-pointer data-[current=true]:font-semibold" data-current={o.value === current || undefined}
                onMouseDown={(event) => event.preventDefault()} onSelect={() => choose(o)}>
                <span>{highlight(o.label, query.trim())}</span>
              </CommandItem>
            ))}
            {!items.length && <CommandItem disabled value="status">Nenhuma opção encontrada</CommandItem>}
            {onCreate && <div role="presentation" className="sticky bottom-0 z-10 -mb-1 bg-popover"><CommandItem id={`${listId}-${items.length}`} value={String(items.length)} disabled={creating}
              data-field-create=""
              className="cursor-pointer rounded-none bg-accent text-accent-foreground data-selected:bg-muted data-selected:text-accent-foreground [&_:is(svg,[data-symbol])]:text-accent-foreground!"
              onMouseDown={(event) => event.preventDefault()} onSelect={() => void create()}>
              <PlusIcon className="size-4.5!" aria-hidden="true" />
              <span className="min-w-0 break-words">{creating ? 'Cadastrando…' : <>{createLabel}{!items.length && query.trim() ? <> “{query.trim()}”</> : null}</>}</span>
            </CommandItem></div>}
          </CommandList>
        </Command>
        {createError && <p role="alert" className="px-3 py-2 text-sm text-destructive">{createError}</p>}
      </Popover>
    </div>
  );
});
