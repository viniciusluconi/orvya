import { useId } from 'react';
import { Checkbox } from '@orvya/ui';
import type { UserGender } from '@orvya/shared';

/** Duas opções exclusivas, apresentadas como checkboxes conforme o cadastro. */
export function GenderField({ value, onChange, error, required = true }: {
  value?: UserGender | null;
  onChange: (gender: UserGender) => void;
  error?: string;
  required?: boolean;
}) {
  const id = useId();
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-invalid={!!error || undefined} aria-describedby={error ? `${id}-error` : undefined}>
      <legend className="mb-2 text-sm font-normal">Gênero{required && <><span aria-hidden="true"> *</span><span className="sr-only"> (obrigatório)</span></>}</legend>
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        <Checkbox label="Masculino" checked={value === 'MALE'} onCheckedChange={(checked) => { if (checked) onChange('MALE'); }} />
        <Checkbox label="Feminino" checked={value === 'FEMALE'} onCheckedChange={(checked) => { if (checked) onChange('FEMALE'); }} />
      </div>
      {error && <p id={`${id}-error`} role="alert" className="m-0 text-sm text-destructive">{error}</p>}
    </fieldset>
  );
}
