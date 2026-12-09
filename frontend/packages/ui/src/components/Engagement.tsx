import { type ReactNode } from 'react';
import { Plus, Trash2 } from '@orvya/ui/icons';
import { IconButton } from './Button';
import { Button } from '@orvya/ui/shadcn/button';

/** Link "+ Adicionar …" usado em campos repetíveis. */
export function AddLink({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button type="button" variant="link" className="" onClick={onClick} disabled={disabled}>
      <Plus aria-hidden />
      {children}
    </Button>
  );
}

/** Linhas repetíveis com lixeira por linha (telefones, e-mails, envolvidos...). */
export function RepeatableRows<T>({
  items,
  onChange,
  render,
  empty,
  addLabel,
  minRows = 0,
}: {
  items: T[];
  onChange: (v: T[]) => void;
  render: (item: T, update: (v: T) => void, index: number) => ReactNode;
  empty: () => T;
  addLabel: string;
  minRows?: number;
}) {
  return (
    <div data-slot="repeatable-rows" className="flex flex-col gap-3">
      {items.map((it, i) => (
        <div key={i} className="flex items-end gap-3">
          <div className="min-w-0 flex-1">
            {render(it, (v) => onChange(items.map((x, j) => (j === i ? v : x))), i)}
          </div>
          {items.length > minRows && (
            <IconButton label="Remover linha" onClick={() => onChange(items.filter((_, j) => j !== i))}>
              <Trash2 aria-hidden />
            </IconButton>
          )}
        </div>
      ))}
      <div>
        <AddLink onClick={() => onChange([...items, empty()])}>{addLabel}</AddLink>
      </div>
    </div>
  );
}
