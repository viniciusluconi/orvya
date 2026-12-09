import { useId } from 'react';
import { Field, TextInput } from './Form';

/** Código de uso único recebido por SMS ou e-mail. É texto para preservar zeros à esquerda. */
export function CodeInput({
  id,
  label = 'Código de confirmação',
  hint,
  error,
  invalid,
  describedBy,
  value,
  onChange,
  disabled,
  autoFocus,
  placeholder,
}: {
  id?: string;
  label?: string;
  hint?: string;
  error?: string;
  invalid?: boolean;
  describedBy?: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
}) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  return (
    <Field htmlFor={inputId} label={label} required hint={hint} error={error}>
      <TextInput
        id={inputId}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={value}
        disabled={disabled}
        autoFocus={autoFocus}
        placeholder={placeholder}
        invalid={invalid}
        aria-describedby={describedBy}
        className="text-center tracking-widest"
        onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, 6))}
      />
    </Field>
  );
}
