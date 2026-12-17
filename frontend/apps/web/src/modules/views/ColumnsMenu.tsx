import { useRef, useState } from 'react';
import { FilterCheckboxGroup, Icon, IconButton, Popover } from '@orvya/ui';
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
      {/* Só o ícone (16/12/2026; antes, "Colunas" com texto); o nome, com a contagem, fica na dica e no leitor de tela. */}
      <IconButton
        ref={anchor}
        label={hidden.length ? `Colunas (${visible.length} visíveis)` : 'Colunas'}
        title={hidden.length ? `Colunas (${visible.length} visíveis)` : 'Colunas'}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="table" />
      </IconButton>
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
        {/* O respiro de 16 px e a largura dos painéis de filtro (FilterPanel); sem ele, título e caixas colavam na borda. */}
        <div data-filter-panel="" className="flex min-w-56 flex-col gap-4 p-4">
          <FilterCheckboxGroup
            title="Colunas visíveis"
            options={columns.map((column) => ({ value: column.key, label: column.label }))}
            selected={visible}
            onChange={(next) =>
              setHidden(next.length ? columns.map((c) => c.key).filter((key) => !next.includes(key)) : [])
            }
          />
        </div>
      </Popover>
    </>
  );
}

/** Tira da tabela as colunas escondidas pela visão. */
export function hideColumns<T extends { key: string }>(columns: T[], hidden: string[]): T[] {
  return hidden.length ? columns.filter((column) => !hidden.includes(column.key)) : columns;
}
