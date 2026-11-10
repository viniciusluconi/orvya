import type { ReactNode } from 'react';
import { Field, FieldDescription, FieldError, FieldLabel } from '@orvya/ui/shadcn/field';

/** Atributos de acessibilidade que o campo repassa ao controle. */
export interface ControlProps {
  id: string;
  'aria-invalid'?: true;
  'aria-required'?: true;
  'aria-describedby'?: string;
}

/**
 * Campo rotulado das páginas públicas (mesmo padrão do LoginPage): rótulo com `*` decorativo quando
 * obrigatório, dica substituída pelo erro e ligação `aria-describedby` com o controle.
 */
export function FormField({
  id,
  label,
  required,
  hint,
  error,
  children,
}: {
  id: string;
  label: ReactNode;
  required?: boolean;
  hint?: ReactNode;
  error?: string;
  children: (control: ControlProps) => ReactNode;
}) {
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <Field data-invalid={!!error || undefined} className="gap-2">
      <FieldLabel htmlFor={id} className="gap-1">
        {label}
        {required && <span aria-hidden className="text-destructive">*</span>}
      </FieldLabel>
      {children({ id, 'aria-invalid': error ? true : undefined, 'aria-required': required ? true : undefined, 'aria-describedby': describedBy })}
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : hint ? <FieldDescription id={`${id}-hint`} className="m-0">{hint}</FieldDescription> : null}
    </Field>
  );
}
