import { useState } from 'react';
import { Segmented } from '@orvya/ui';

export const Default = () => {
  const [v, setV] = useState('PF');
  return (
    <Segmented
      ariaLabel="Tipo de pessoa"
      value={v}
      onChange={setV}
      options={[
        { value: 'PF', label: 'Pessoa física' },
        { value: 'PJ', label: 'Pessoa jurídica' },
      ]}
    />
  );
};

export const Period = () => {
  const [v, setV] = useState('semana');
  return (
    <Segmented
      ariaLabel="Período"
      value={v}
      onChange={setV}
      options={[
        { value: 'dia', label: 'Dia' },
        { value: 'semana', label: 'Semana' },
        { value: 'mes', label: 'Mês' },
        { value: 'ano', label: 'Ano', disabled: true },
      ]}
    />
  );
};
