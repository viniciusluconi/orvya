import { createContext, useContext, type AriaAttributes } from 'react';

export const FieldContext = createContext<{
  labelId?: string;
  descriptionId?: string;
  invalid?: boolean;
  required?: boolean;
}>({});

/** Associa também controles compostos ao rótulo e à mensagem do Field. */
export function useFieldControl(props: AriaAttributes & { invalid?: boolean }) {
  const field = useContext(FieldContext);
  const invalid = props.invalid ?? field.invalid;
  return {
    'aria-labelledby': props['aria-labelledby'] ?? (props['aria-label'] ? undefined : field.labelId),
    'aria-describedby':
      [
        ...new Set(
          [props['aria-describedby'], field.descriptionId]
            .flatMap((id) => id?.split(/\s+/) ?? [])
            .filter(Boolean),
        ),
      ].join(' ') || undefined,
    'aria-invalid': props['aria-invalid'] ?? (invalid || undefined),
    'aria-required': props['aria-required'] ?? (field.required || undefined),
  };
}
