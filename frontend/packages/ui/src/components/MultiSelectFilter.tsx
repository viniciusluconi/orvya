import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDownIcon } from '@orvya/ui/icons';
import { Button } from '@orvya/ui/shadcn/button';
import { Checkbox, type Option } from './Form';
import { FilterPanel, FilterSection, Popover } from './Popover';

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
  const anchor = useRef<HTMLButtonElement>(null);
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
  const close = () => setOpen(false);
  // O botão mostra só o valor (sem o título do filtro): "Todos", a opção escolhida ou a contagem; o título fica no nome acessível.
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
        {options.map((option) => (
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
        {!options.length && <span className="text-sm text-muted-foreground">{emptyLabel}</span>}
      </div>
    </FilterSection>
  );
  return (
    <>
      <Button
        ref={anchor}
        type="button"
        variant="filter"
        className={className}
        aria-label={ariaLabel ?? `${title}: ${summary}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((current) => !current)}
      >
        {icon}
        {summary}
        <ChevronDownIcon className="size-4.5!" aria-hidden="true" />
      </Button>
      <Popover variant="filter" anchor={anchor} id={id} open={open} onClose={close} trapFocus role="dialog" label={title}>
        {immediate ? (
          <div className="min-w-[min(var(--size-filter-w),calc(100vw-var(--space-5)))] p-4">{section}</div>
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
      </Popover>
    </>
  );
}
