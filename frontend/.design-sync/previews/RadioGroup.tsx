import { useState } from 'react';
import { RadioGroup, Field } from '@orvya/ui';

export const Horizontal = () => {
  const [v, setV] = useState('A');
  return (
    <RadioGroup
      ariaLabel="Situação da parcela"
      value={v}
      onChange={setV}
      options={[
        { value: 'A', label: 'A receber' },
        { value: 'B', label: 'Recebida' },
        { value: 'C', label: 'Cancelada' },
      ]}
    />
  );
};

export const Vertical = () => {
  const [v, setV] = useState('mensal');
  return (
    <Field label="Periodicidade da cobrança">
      <RadioGroup
        vertical
        value={v}
        onChange={setV}
        options={[
          { value: 'unica', label: 'Parcela única' },
          { value: 'mensal', label: 'Mensal' },
          { value: 'exito', label: 'Somente no êxito' },
        ]}
      />
    </Field>
  );
};

export const Disabled = () => (
  <RadioGroup
    ariaLabel="Tipo de pessoa"
    disabled
    value="PF"
    onChange={() => undefined}
    options={[
      { value: 'PF', label: 'Pessoa física' },
      { value: 'PJ', label: 'Pessoa jurídica' },
    ]}
  />
);
