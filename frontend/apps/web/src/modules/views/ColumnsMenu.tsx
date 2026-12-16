import { useRef, useState } from 'react';
import { Button, FilterCheckboxGroup, Icon, Popover } from '@orvya/ui';
import { useHiddenColumns } from './useListViews';

/**
 * "Colunas": escolhe as colunas visíveis da tabela. A escolha vai para a URL (`cols`) e entra na visão salva junto com
 * os filtros. Ao menos uma coluna fica sempre visível.
 */
export function ColumnsMenu({ columns }: { columns: { key: string; label: string }[] }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const { hidden, setHidden } = useHiddenColumns();
  const visible = columns.filter((column) => !hidden.includes(column.key)).map((column) => column.key);
  return (
    <>
      <Button
        ref={anchor}
        variant="ghost"
        size="sm"
        icon={<Icon name="table" />}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
      >
        {hidden.length ? `Colunas (${visible.length})` : 'Colunas'}
      </Button>
      <Popover
        anchor={anchor}
        open={open}
        onClose={() => setOpen(false)}
        align="end"
        variant="filter"
        role="dialog"
        label="Colunas"
        trapFocus
      >
        <FilterCheckboxGroup
          title="Colunas visíveis"
          options={columns.map((column) => ({ value: column.key, label: column.label }))}
          selected={visible}
          onChange={(next) =>
            setHidden(next.length ? columns.map((c) => c.key).filter((key) => !next.includes(key)) : [])
          }
        />
      </Popover>
    </>
  );
}

/** Tira da tabela as colunas escondidas pela visão. */
export function hideColumns<T extends { key: string }>(columns: T[], hidden: string[]): T[] {
  return hidden.length ? columns.filter((column) => !hidden.includes(column.key)) : columns;
}
