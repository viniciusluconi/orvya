import { useEffect, useRef, useState } from 'react';
import { Autocomplete, Field, type AcOption } from '@orvya/ui';

const CONTACTS: AcOption[] = [
  { id: '1', label: 'Mercado Bom Preço Ltda.', sublabel: 'Cliente' },
  { id: '2', label: 'Maria Aparecida Souza', sublabel: 'Cliente' },
  { id: '3', label: 'João Pereira Lima', sublabel: 'Parte contrária' },
  { id: '4', label: 'Construtora Horizonte S.A.', sublabel: 'Cliente' },
];
const load = async (q: string) => CONTACTS.filter((o) => o.label.toLowerCase().includes(q.toLowerCase()));

export const Selected = () => {
  const [v, setV] = useState<AcOption | null>(CONTACTS[1]);
  return (
    <div className="w-80">
      <Field label="Cliente" htmlFor="ac-1">
        <Autocomplete id="ac-1" value={v} onChange={setV} load={load} placeholder="Encontre um contato" />
      </Field>
    </div>
  );
};

export const Open = () => {
  const [v, setV] = useState<AcOption | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.querySelector('input')?.click();
  }, []);
  return (
    <div ref={root} className="w-80" style={{ height: 300 }}>
      <Field label="Cliente" htmlFor="ac-2">
        <Autocomplete
          id="ac-2"
          value={v}
          onChange={setV}
          load={load}
          creatable
          placeholder="Encontre um contato"
        />
      </Field>
    </div>
  );
};

export const Invalid = () => {
  const [v, setV] = useState<AcOption | null>(null);
  return (
    <div className="w-80">
      <Field label="Processo" htmlFor="ac-3" required error="Selecione um processo.">
        <Autocomplete
          id="ac-3"
          value={v}
          onChange={setV}
          load={load}
          invalid
          placeholder="Digite o título ou número do processo"
        />
      </Field>
    </div>
  );
};
