import { useState } from 'react';
import { TimeInput, DateInput, Field } from '@orvya/ui';

export const Default = () => {
  const [v, setV] = useState('14:30');
  return (
    <div className="w-48">
      <Field label="Hora da audiência" htmlFor="ti-1">
        <TimeInput id="ti-1" value={v} onChange={setV} />
      </Field>
    </div>
  );
};

export const WithDate = () => {
  const [d, setD] = useState<string | null>('2026-11-18');
  const [t, setT] = useState('09:00');
  return (
    <Field label="Início">
      <DateInput
        aria-label="Data e hora de início"
        value={d}
        onChange={setD}
        timeFields={[{ label: 'Hora', value: t, onChange: setT }]}
      />
    </Field>
  );
};

export const Invalid = () => {
  const [v, setV] = useState('');
  return (
    <div className="w-48">
      <Field label="Até" htmlFor="ti-3" error="Hora inválida.">
        <TimeInput id="ti-3" invalid value={v} onChange={setV} />
      </Field>
    </div>
  );
};
