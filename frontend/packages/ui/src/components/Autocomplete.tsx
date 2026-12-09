import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { SelectSearchControl, SelectSearchItem } from '@orvya/ui/shadcn/select';
import { Button } from '@orvya/ui/shadcn/button';
import { useFieldControl } from './fieldContext';
import { Chip } from './Chips';

export interface AcOption {
  id: string;
  label: string;
  sublabel?: string | null;
  [k: string]: unknown;
}

/** Destaca (600) o trecho pesquisado; usado pelas sugestões do Autocomplete e da pesquisa do cabeçalho. */
/** Destaca no peso 600 todos os trechos do rótulo iguais ao termo digitado (sem diferenciar maiúsculas). */
export function highlight(label: string, q: string): ReactNode {
  if (!q) return label;
  const term = q.toLowerCase();
  const lower = label.toLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  for (let i = lower.indexOf(term, from); i >= 0; i = lower.indexOf(term, from)) {
    if (i > from) parts.push(label.slice(from, i));
    parts.push(
      <b key={i} className="font-semibold">
        {label.slice(i, i + q.length)}
      </b>,
    );
    from = i + q.length;
  }
  if (!parts.length) return label;
  if (from < label.length) parts.push(label.slice(from));
  return <>{parts}</>;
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

/** Autocomplete assíncrono (Select pesquisável) com termo em negrito e opção "Adicionar <texto>" (doc 02 §4.2). */
export function Autocomplete({
  value,
  onChange,
  load,
  placeholder,
  creatable,
  onCreate,
  createLabel,
  invalid,
  disabled,
  id,
  minChars = 0,
  ...aria
}: AutocompleteProps) {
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
  const listId = useId();
  const loadRef = useRef(load);
  loadRef.current = load;
  const controlAria = useFieldControl({ invalid, ...aria });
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
      loadRef
        .current(q)
        .then((r) => !cancelled && setItems(r))
        .catch(() => {
          if (!cancelled) {
            setItems([]);
            setFailed(true);
          }
        })
        .finally(() => !cancelled && setLoading(false));
    };
    // A abertura carrega imediatamente; só a digitação mantém o debounce.
    const t = q ? setTimeout(fetchOptions, 200) : undefined;
    if (!q) fetchOptions();
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q, open, minChars, disabled, value, attempt]);

  const showCreate =
    creatable &&
    !loading &&
    !failed &&
    q.trim().length > 0 &&
    (createLabel ? items.length === 0 : !items.some((i) => i.label.toLowerCase() === q.trim().toLowerCase()));
  const showClear = !!value && !q;
  const resultCount = items.length + (showCreate ? 1 : 0);
  const total = resultCount + (showClear ? 1 : 0);
  const activeId = open && active < total ? `${listId}-${active}` : undefined;
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  const choose = async (idx: number) => {
    if (idx < 0 || idx >= total || creationLock.current) return;
    if (idx < items.length) onChange(items[idx]);
    else if (idx === resultCount) onChange(null);
    else if (showCreate) {
      creationLock.current = true;
      flushSync(() => setOpen(false));
      setCreating(true);
      setCreateError(false);
      try {
        const created = onCreate ? await onCreate(q.trim()) : { id: `new:${q.trim()}`, label: q.trim() };
        if (created) onChange(created);
        else {
          setOpen(true);
          return;
        }
      } catch {
        setCreateError(true);
        setOpen(true);
        return;
      } finally {
        creationLock.current = false;
        setCreating(false);
      }
    }
    setOpen(false);
    setQ('');
  };

  const handleListKeyDown: import('react').KeyboardEventHandler<HTMLInputElement> = (e) => {
    if (e.nativeEvent.isComposing) return;
    if (!open && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      setOpen(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.max(0, Math.min(a + (e.key === 'ArrowDown' ? 1 : -1), total - 1)));
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      if (total) void choose(active);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  function close() {
    setOpen(false);
    setQ('');
    setCreateError(false);
  }

  const item = (index: number, label: ReactNode, key: string, selected = false) => (
    <SelectSearchItem
      key={key}
      id={`${listId}-${index}`}
      value={key}
      active={index === active}
      aria-selected={selected}
      className="whitespace-nowrap max-md:whitespace-normal max-md:[overflow-wrap:anywhere]"
      disabled={creating}
      onHighlight={() => setActive(index)}
      onChoose={() => void choose(index)}
    >
      <span>{label}</span>
    </SelectSearchItem>
  );
  return (
    <SelectSearchControl
      open={open && !disabled}
      onOpenChange={(next) => (next ? setOpen(true) : close())}
      value={value ? `item:${value.id}` : ''}
      displayValue={value?.label ?? ''}
      className="relative min-w-0 max-w-full"
      listProps={{
        id: listId,
        'aria-label': aria['aria-label'] ?? 'Opções',
        'aria-labelledby': controlAria['aria-labelledby'],
        'aria-busy': loading || creating || undefined,
      }}
      inputProps={{
        ...aria,
        ...controlAria,
        id,
        listId,
        activeId,
        invalid,
        disabled: disabled || creating,
        'aria-busy': creating || undefined,
        value: q,
        placeholder: open ? value?.label || placeholder : placeholder,
        onFocus: (event) => event.currentTarget.select(),
        onClick: () => setOpen(true),
        onChange: (event) => {
          setQ(event.currentTarget.value);
          setActive(0);
          setCreateError(false);
          setOpen(true);
        },
        onKeyDown: handleListKeyDown,
      }}
    >
      {items.map((option, index) =>
        item(index, highlight(option.label, q), `item:${option.id}`, option.id === value?.id),
      )}
      {showCreate &&
        item(
          items.length,
          createLabel ? (
            `+ ${createLabel}`
          ) : (
            <>
              Adicionar <b className="font-semibold">{q.trim()}</b>
            </>
          ),
          'create',
        )}
      {!resultCount && (
        <div role="status" className="px-3 py-2 text-sm text-muted-foreground">
          {loading
            ? 'Carregando…'
            : failed
              ? 'Não foi possível carregar as opções.'
              : q.length < minChars
                ? 'Digite para pesquisar'
                : 'Nenhum resultado encontrado'}
        </div>
      )}
      {showClear && item(resultCount, 'Limpar seleção', 'clear')}
      {createError && (
        <p role="alert" className="px-3 pb-2 text-sm text-destructive">
          Não foi possível cadastrar a opção. Sua entrada foi preservada; tente novamente.
        </p>
      )}
      {failed && (
        <Button
          type="button"
          variant="link"
          size="sm"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setAttempt((value) => value + 1)}
        >
          Tentar novamente
        </Button>
      )}
    </SelectSearchControl>
  );
}

/** Seleção múltipla com chips (Badge do shadcn), ex.: "Envolver mais pessoas". */
export function MultiAutocomplete({
  values,
  onChange,
  load,
  placeholder,
  invalid,
  'aria-label': ariaLabel,
}: {
  values: AcOption[];
  onChange: (v: AcOption[]) => void;
  load: (q: string) => Promise<AcOption[]>;
  placeholder?: string;
  invalid?: boolean;
  'aria-label'?: string;
}) {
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
