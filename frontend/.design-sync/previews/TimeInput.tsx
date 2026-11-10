import { useState } from 'react';
import { TimeInput, DateInput, Field } from '@orvya/ui';

export const Default = () => {
  const [v, setV] = useState('14:30');
  return <div className="w-48"><Field label="Hora da audiência" htmlFor="ti-1"><TimeInput id="ti-1" value={v} onChange={setV} /></Field></div>;
};

export const WithDate = () => {
  const [d, setD] = useState<string | null>('2026-11-18');
  const [t, setT] = useState('09:00');
  return (
    <Field label="Início">
      <div className="flex items-center gap-2">
        <DateInput aria-label="Data de início" value={d ?? ''} onChange={setD} />
        <TimeInput aria-label="Hora de início" value={t} onChange={setT} style={{ maxWidth: 90 }} />
      </div>
    </Field>
  );
};

export const Invalid = () => {
  const [v, setV] = useState('');
  return <div className="w-48"><Field label="Até" htmlFor="ti-3" error="Hora inválida."><TimeInput id="ti-3" invalid value={v} onChange={setV} /></Field></div>;
};
