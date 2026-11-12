import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SearchBox } from '@orvya/ui';
import { ChevronDown, X } from '@orvya/ui/icons';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@orvya/ui/shadcn/dropdown-menu';
import { cn } from '@orvya/ui/lib/utils';

/** Linha de busca e filtros das listagens: tudo à esquerda, na ordem busca → filtros → "Limpar filtros". */
export function FilterBar({ children, className, label = 'Filtros' }: { children: ReactNode; className?: string; label?: string }) {
  return <div role="search" aria-label={label} className={cn('mb-4 flex flex-wrap items-center gap-2', className)}>{children}</div>;
}

/**
 * Busca das listagens, no campo compartilhado `SearchBox` (240 px): aplica o termo depois de 350 ms sem digitar (ou no
 * Enter) e limpa pelo × ou pelo Escape. O valor aplicado vem da URL; o rascunho só existe enquanto a pessoa digita.
 */
export function SearchInput({ value, onChange, placeholder, label, minLength = 2, className }: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label?: string;
  /** Termos menores que isto não são enviados (o backend exige no mínimo 2 caracteres). */
  minLength?: number;
  className?: string;
}) {
  const [draft, setDraft] = useState(value);
  const committed = useRef(value);
  useEffect(() => { setDraft(value); committed.current = value; }, [value]);
  const commit = (next: string) => {
    const term = next.trim();
    const applied = term.length >= minLength ? term : '';
    if (applied === committed.current) return;
    committed.current = applied;
    onChange(applied);
  };
  useEffect(() => {
    if (draft === value) return;
    const timer = window.setTimeout(() => commit(draft), 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);
  return (
    <SearchBox
      type="search"
      autoComplete="off"
      inputLabel={label ?? placeholder}
      placeholder={placeholder}
      className={className}
      value={draft}
      onChange={setDraft}
      onClear={() => { setDraft(''); commit(''); }}
      onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commit(draft); } }}
    />
  );
}

export interface FilterOption {
  value: string;
  label: string;
  count?: number;
}

const chip = 'inline-flex h-10 max-w-full items-center gap-1 rounded-md pr-2 pl-3 text-sm whitespace-nowrap text-foreground';

/**
 * Filtro compacto em "chip" com menu: mostra só a opção escolhida (ex.: "Ativas"). Com `multiple`, o valor é uma
 * lista separada por vírgulas e o botão mostra "Rótulo (n)"; cada opção liga ou desliga sem fechar o menu.
 */
export function FilterMenu({ label, value, options, onChange, multiple, placeholder, allLabel }: {
  label: string;
  value: string;
  options: FilterOption[];
  onChange: (value: string) => void;
  multiple?: boolean;
  /** Texto do botão sem escolha (padrão: o próprio rótulo). */
  placeholder?: string;
  /** Opção que limpa o filtro, no topo do menu (ex.: "Todos os planos"). */
  allLabel?: string;
}) {
  const selected = multiple ? value.split(',').filter(Boolean) : [];
  const current = multiple ? null : options.find((option) => option.value === value) ?? null;
  // Só o valor no botão (sem o título do filtro); o título fica no nome acessível e no topo do menu.
  const one = selected.length === 1 ? options.find((option) => option.value === selected[0])?.label : undefined;
  const text = multiple
    ? (selected.length ? one ?? `${selected.length} selecionados` : allLabel ?? 'Todos')
    : current?.label ?? allLabel ?? (placeholder && placeholder !== label ? placeholder : 'Todos');
  const active = multiple ? selected.length > 0 : !!current && current.value !== '';
  const describe = (option: FilterOption) => `${option.label}${option.count !== undefined ? ` (${option.count.toLocaleString('pt-BR')})` : ''}`;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`${label}: ${multiple ? (selected.length ? `${selected.length} selecionado(s)` : 'todos') : current?.label ?? 'todos'}`}
          className={cn(chip, active ? 'bg-primary-soft text-primary-soft-foreground hover:bg-primary-soft' : 'bg-filter hover:bg-filter-hover', 'aria-expanded:bg-filter-hover')}
        >
          <span className="truncate">{text}</span>
          <ChevronDown size={16} aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-[var(--size-popover-min-w)] max-w-[calc(100vw-var(--space-5))]">
        <DropdownMenuLabel className="text-xs text-muted-foreground">{label}</DropdownMenuLabel>
        {multiple ? (
          <>
            {options.map((option) => (
              <DropdownMenuCheckboxItem
                key={option.value}
                checked={selected.includes(option.value)}
                onSelect={(event) => event.preventDefault()}
                onCheckedChange={(checked) => onChange((checked ? [...selected, option.value] : selected.filter((item) => item !== option.value)).join(','))}
              >
                {describe(option)}
              </DropdownMenuCheckboxItem>
            ))}
            {selected.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuCheckboxItem checked={false} onCheckedChange={() => onChange('')}>Limpar seleção</DropdownMenuCheckboxItem>
              </>
            )}
          </>
        ) : (
          <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
            {allLabel && <DropdownMenuRadioItem value="">{allLabel}</DropdownMenuRadioItem>}
            {options.map((option) => (
              <DropdownMenuRadioItem key={option.value} value={option.value}>{describe(option)}</DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Link "Limpar filtros", ao fim da barra, só quando há filtro aplicado. */
export function ClearFilters({ visible, onClear }: { visible: boolean; onClear: () => void }) {
  if (!visible) return null;
  return <button type="button" className="px-1 text-sm text-primary-text hover:text-primary-text-hover hover:underline" onClick={onClear}>Limpar filtros</button>;
}

/** Pílula do filtro por entidade vinda de outra tela (ex.: "Escritório: Silva"), removível. */
export function FilterPill({ label, value, onRemove }: { label: string; value: ReactNode; onRemove: () => void }) {
  return (
    <span className="inline-flex h-8 items-center gap-2 rounded-full bg-primary-soft px-3 text-sm text-primary-soft-foreground">
      <span className="sr-only">{label}: </span><strong className="font-semibold">{value}</strong>
      <button type="button" aria-label={`Remover filtro ${label}`} className="flex size-5 items-center justify-center rounded-full hover:bg-background/60" onClick={onRemove}>
        <X size={14} aria-hidden />
      </button>
    </span>
  );
}
