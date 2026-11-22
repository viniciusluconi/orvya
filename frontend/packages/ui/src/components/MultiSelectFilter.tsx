import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { SelectSearchControl } from '@orvya/ui/shadcn/select';
import { normalizeOption } from '@orvya/ui/shadcn/option-search';
import { Button } from '@orvya/ui/shadcn/button';
import { Checkbox, type Option } from './Form';
import { FilterPanel, FilterSection } from './Popover';

export interface MultiSelectFilterProps {
  label: string;
  title?: string;
  value: string[];
  options: Option[];
  onChange: (value: string[]) => void;
  /** Modo imediato para filtros da querystring; o padrão confirma com Aplicar. */
  immediate?: boolean;
  icon?: ReactNode;
  className?: string;
  emptyLabel?: string;
  'aria-label'?: string;
}

export function MultiSelectFilter({
  label,
  title = label,
  value,
  options,
  onChange,
  immediate,
  icon,
  className,
  emptyLabel = 'Nenhuma opção disponível.',
  'aria-label': ariaLabel,
}: MultiSelectFilterProps) {
  const [query, setQuery] = useState('');
  const id = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) setDraft(value);
    wasOpen.current = open;
  }, [open, value]);
  const selected = immediate ? value : draft;
  const change = immediate ? onChange : setDraft;
  const close = () => { setOpen(false); setQuery(''); };
  const term = normalizeOption(query);
  const visible = options.filter(option => normalizeOption(option.label).includes(term));
  const summary = !value.length ? 'Todos' : value.length === 1 ? (options.find((option) => option.value === value[0])?.label ?? '1 selecionado') : `${value.length} selecionados`;
  const section = (
    <FilterSection
      title={title}
      action={
        selected.length ? (
          <Button type="button" variant="link" size="sm" className="" onClick={() => change([])}>
            Limpar
          </Button>
        ) : undefined
      }
    >
      <div className="flex max-h-80 flex-col gap-2 overflow-y-auto">
        {visible.map((option) => (
          <Checkbox
            key={option.value}
            label={option.label}
            disabled={option.disabled}
            checked={selected.includes(option.value)}
            onCheckedChange={(checked) =>
              change(
                (checked === true)
                  ? [...selected, option.value]
                  : selected.filter((v) => v !== option.value),
              )}
          />
        ))}
        {!visible.length && <span className="text-sm text-muted-foreground">{options.length ? 'Nenhuma opção encontrada' : emptyLabel}</span>}
      </div>
    </FilterSection>
  );
  return (
    <SelectSearchControl open={open} displayValue={summary} onOpenChange={next => next ? setOpen(true) : close()} className={className}
      listProps={{ role: 'dialog', id, 'aria-label': title }}
      inputProps={{
        listId: id, 'aria-label': ariaLabel ?? `${title}: ${summary}`, 'aria-haspopup': 'dialog',
        value: query, placeholder: summary, leadingIcon: icon,
        onFocus: event => event.currentTarget.select(),
        onChange: event => { setQuery(event.currentTarget.value); setOpen(true); },
        onClick: () => setOpen(true),
        onKeyDown: event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape' && open) {
            event.preventDefault(); close();
          } else if (event.key === 'Enter' || event.key === 'ArrowDown' || (!open && event.key === ' ')) {
            event.preventDefault();
            if (open) {
              const panel = document.getElementById(id);
              const first = panel?.querySelector<HTMLElement>('[role="checkbox"]:not(:disabled)') ?? panel?.querySelector('button:not(:disabled)');
              first?.focus();
            } else setOpen(true);
          }
        },
      }}>
      {immediate ? (
        <div className="p-4">{section}</div>
      ) : (
        <FilterPanel
          onCancel={close}
          onApply={() => {
            onChange(draft);
            close();
          }}
        >
          {section}
        </FilterPanel>
      )}
    </SelectSearchControl>
  );
}
