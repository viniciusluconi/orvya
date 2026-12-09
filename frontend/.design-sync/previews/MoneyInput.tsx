import { useState } from 'react';
import { MoneyInput, Field, FormRow } from '@orvya/ui';

export const Default = () => {
  const [v, setV] = useState<string | null>('15800.00');
  return (
    <div className="w-72">
      <Field label="Valor da causa" htmlFor="mi-1">
        <MoneyInput id="mi-1" value={v ?? ''} onChange={setV} />
      </Field>
    </div>
  );
};

export const Fees = () => {
  const [a, setA] = useState<string | null>('32400.00');
  const [b, setB] = useState<string | null>(null);
  const [c, setC] = useState<string | null>('-2310.00');
  return (
    <FormRow cols={3}>
      <Field label="Honorários contratuais" htmlFor="mi-2">
        <MoneyInput id="mi-2" value={a ?? ''} onChange={setA} />
      </Field>
      <Field label="Honorários de êxito" htmlFor="mi-3" hint="Opcional">
        <MoneyInput id="mi-3" value={b ?? ''} onChange={setB} />
      </Field>
      <Field label="Ajuste (pode ser negativo)" htmlFor="mi-4">
        <MoneyInput id="mi-4" allowNegative value={c ?? ''} onChange={setC} />
      </Field>
    </FormRow>
  );
};

export const Invalid = () => {
  const [v, setV] = useState<string | null>(null);
  return (
    <div className="w-72">
      <Field label="Valor da parcela" htmlFor="mi-5" required error="Informe o valor.">
        <MoneyInput id="mi-5" invalid value={v ?? ''} onChange={setV} />
      </Field>
    </div>
  );
};
