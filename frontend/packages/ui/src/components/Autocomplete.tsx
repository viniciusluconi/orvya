import { useCommandList } from '@orvya/ui/hooks/use-command-list';
import { Command, CommandItem, CommandList } from '@orvya/ui/shadcn/command';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDownIcon, XIcon } from '@orvya/ui/icons';
import { Button } from '@orvya/ui/shadcn/button';
import { InputGroupButton } from '@orvya/ui/shadcn/input-group';
import { useFieldControl } from './fieldContext';
import { TextInput } from './Form';
import { Popover } from './Popover';
import { Chip } from './Chips';

export interface AcOption {
  id: string;
  label: string;
  sublabel?: string | null;
  [k: string]: unknown;
}

/** Destaca (600) o trecho pesquisado; usado pelas sugestões do Autocomplete e da pesquisa do cabeçalho. */
export function highlight(label: string, q: string): ReactNode {
  if (!q) return label;
  const i = label.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return label;
  return (
    <>
      {label.slice(0, i)}
      <b className="font-semibold">{label.slice(i, i + q.length)}</b>
      {label.slice(i + q.length)}
    </>
  );
}

export interface AutocompleteProps {
  value: AcOption | null;
  onChange: (v: AcOption | null) => void;
  load: (q: string) => Promise<AcOption[]>;
  placeholder?: string;
  creatable?: boolean;
  onCreate?: (text: string) => Promise<AcOption | null> | AcOption | null;
  /** Rótulo fixo da opção de cadastro (ex.: "Adicionar novo cliente"); com ele, a opção só aparece quando nada é encontrado. */
  createLabel?: string;
  invalid?: boolean;
  disabled?: boolean;
  id?: string;
  minChars?: number;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  'aria-required'?: boolean;
}

/** Autocomplete assíncrono (combobox ARIA + Popover) com termo em negrito e opção "Adicionar <texto>" (doc 02 §4.2). */
export function Autocomplete({ value, onChange, load, placeholder, creatable, onCreate, createLabel, invalid, disabled, id, minChars = 0, ...aria }: AutocompleteProps) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AcOption[]>([]);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState(false);
  const creationLock = useRef(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const anchor = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const restoreFocus = useRef(false);
  const loadRef = useRef(load);
  loadRef.current = load;
  const controlAria = useFieldControl({ invalid, ...aria });
  useLayoutEffect(() => {
    if (restoreFocus.current) { restoreFocus.current = false; input.current?.focus(); }
  });

  useEffect(() => {
    let cancelled = false;
    setItems([]);
    setFailed(false);
    setActive(0);
    if (!open || disabled || q.length < minChars) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const fetchOptions = () => {
      loadRef.current(q)
        .then((r) => !cancelled && setItems(r))
        .catch(() => { if (!cancelled) { setItems([]); setFailed(true); } })
        .finally(() => !cancelled && setLoading(false));
    };
    // A abertura carrega imediatamente; só a digitação mantém o debounce.
    const t = q ? setTimeout(fetchOptions, 200) : undefined;
    if (!q) fetchOptions();
    return () => { cancelled = true; clearTimeout(t); };
  }, [q, open, minChars, disabled, value, attempt]);

  const showCreate = creatable && !loading && !failed && q.trim().length > 0 && (createLabel ? items.length === 0 : !items.some((i) => i.label.toLowerCase() === q.trim().toLowerCase()));
  const total = items.length + (showCreate ? 1 : 0);
  const { listId, activeId, ref: commandListRef } = useCommandList(active, items);

  const choose = async (idx: number) => {
    if (idx < 0 || idx >= total || creationLock.current) return;
    restoreFocus.current = true;
    if (idx < items.length) onChange(items[idx]);
    else if (showCreate) {
      creationLock.current = true; setCreating(true); setCreateError(false);
      try {
        const created = onCreate ? await onCreate(q.trim()) : { id: `new:${q.trim()}`, label: q.trim() };
        if (created) onChange(created); else return;
      } catch { setCreateError(true); return; }
      finally { creationLock.current = false; setCreating(false); }
    }
    setOpen(false); setQ('');
  };

  const handleListKeyDown: import('react').KeyboardEventHandler<HTMLInputElement> = (e) => {
          if (!open && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            setOpen(true);
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((a) => Math.max(0, Math.min(a + 1, total - 1)));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter' && open && total > 0) {
            e.preventDefault();
            choose(active);
          } else if (e.key === 'Escape' && open) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
            input.current?.focus();
          } else if (e.key === 'Tab') setOpen(false);
        };

  return (
    <div ref={anchor} data-field-picker="" data-open={open || undefined} className="relative min-w-0 max-w-full">
      <TextInput
        ref={input}
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && total > 0 ? activeId : undefined}
        value={value?.label ?? ''}
        readOnly
        invalid={invalid}
        disabled={disabled || creating}
        placeholder={placeholder}
        icon={<ChevronDownIcon className="size-5!" aria-hidden />}
        iconLabel={open ? 'Fechar opções' : 'Mostrar opções'}
        onIconClick={() => { input.current?.focus(); setOpen((current) => !current); }}
        trailingActions={value && !disabled ? (
          <InputGroupButton size="icon-xs" aria-label="Limpar seleção" disabled={creating} onClick={() => { restoreFocus.current = true; setQ(''); setOpen(false); onChange(null); }}>
            <XIcon className="size-4" aria-hidden />
          </InputGroupButton>
        ) : undefined}
        onClick={() => setOpen(true)}
        onKeyDown={handleListKeyDown}
        {...aria}
        {...controlAria}
      />
      {/* O foco vai para a pesquisa interna: ela também é combobox e aponta a opção destacada para o leitor de tela. */}
      <Popover variant="search" initialFocus={searchInput} anchor={anchor} open={open && !disabled} onClose={() => setOpen(false)} matchWidth>
        <Command data-field-options="" shouldFilter={false} value={String(active)} onValueChange={(value) => setActive(Number(value))}><div className="field-options-search"><input ref={searchInput} role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list" aria-activedescendant={total > 0 ? activeId : undefined} aria-label="Pesquisar opções" autoComplete="off" value={q} onChange={(event) => { setQ(event.target.value); setActive(0); }} onKeyDown={(event) => { handleListKeyDown(event); if (['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key)) event.stopPropagation(); }} /></div>
          <CommandList ref={commandListRef} className="overflow-x-auto py-1" role="listbox" tabIndex={0} id={listId} aria-label={aria['aria-label'] ?? 'Opções'} aria-labelledby={controlAria['aria-labelledby']} aria-busy={loading || creating || undefined}>
          {items.map((o, i) => (
            <CommandItem key={o.id} id={`${listId}-${i}`} value={String(i)} className="cursor-pointer whitespace-nowrap" onMouseDown={(e) => e.preventDefault()} onSelect={() => choose(i)}>
              <span>{highlight(o.label, q)}</span>
            </CommandItem>
          ))}
          {showCreate && (
            <CommandItem id={`${listId}-${items.length}`} value={String(items.length)} className={createLabel ? 'cursor-pointer text-primary-text data-[selected=true]:text-primary-text-hover' : ''} onMouseDown={(e) => e.preventDefault()} onSelect={() => choose(items.length)}>
              {createLabel ? (
                <span>+ {createLabel}</span>
              ) : (
                <span>
                  Adicionar <b className="font-semibold">{q.trim()}</b>
                </span>
              )}
            </CommandItem>
          )}
          {!total && <CommandItem disabled value="status" className="">{loading ? 'Carregando...' : failed ? 'Não foi possível carregar as opções.' : q.length < minChars ? 'Digite para pesquisar' : 'Nenhum resultado encontrado'}</CommandItem>}
        </CommandList></Command>
        {creating && <p role="status" className="px-3 pb-2 text-sm text-muted-foreground">Cadastrando opção…</p>}
        {createError && <p role="alert" className="px-3 pb-2 text-sm text-destructive">Não foi possível cadastrar a opção. Sua entrada foi preservada; tente novamente.</p>}
        {failed && <Button type="button" variant="link" size="sm" onMouseDown={(event) => event.preventDefault()} onClick={() => setAttempt((value) => value + 1)}>Tentar novamente</Button>}
      </Popover>
    </div>
  );
}

/** Seleção múltipla com chips (Badge do shadcn), ex.: "Envolver mais pessoas". */
export function MultiAutocomplete({ values, onChange, load, placeholder, invalid, 'aria-label': ariaLabel }: { values: AcOption[]; onChange: (v: AcOption[]) => void; load: (q: string) => Promise<AcOption[]>; placeholder?: string; invalid?: boolean; 'aria-label'?: string }) {
  const aria = useFieldControl({ 'aria-label': ariaLabel });
  return (
    <div>
      <Autocomplete
        value={null}
        aria-label={ariaLabel ?? (aria['aria-labelledby'] ? undefined : placeholder)}
        invalid={invalid}
        placeholder={placeholder}
        load={async (q) => (await load(q)).filter((o) => !values.some((v) => v.id === o.id))}
        onChange={(o) => o && onChange([...values, o])}
      />
      {values.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {values.map((v) => (
            <Chip key={v.id} onRemove={() => onChange(values.filter((x) => x.id !== v.id))}>
              {v.label}
            </Chip>
          ))}
        </div>
      )}
    </div>
  );
}
