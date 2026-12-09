import { useState } from 'react';
import { DateInput, Field } from '@orvya/ui';

export const Default = () => {
  const [date, setDate] = useState<string | null>('2026-10-27');
  return (
    <div className="w-72">
      <Field label="Data do protocolo" htmlFor="di-1">
        <DateInput id="di-1" value={date ?? ''} onChange={setDate} />
      </Field>
    </div>
  );
};

export const Empty = () => {
  const [date, setDate] = useState<string | null>(null);
  return (
    <div className="w-72">
      <Field label="Prazo final" htmlFor="di-2" required error="Informe o prazo.">
        <DateInput id="di-2" invalid value={date ?? ''} onChange={setDate} />
      </Field>
    </div>
  );
};
