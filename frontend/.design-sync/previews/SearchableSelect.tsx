import { useEffect, useRef, useState } from 'react';
import { Select, Field } from '@orvya/ui';

const MEMBERS = [
  { value: 'ana', label: 'Ana Lima' },
  { value: 'joao', label: 'João Pereira' },
  { value: 'marina', label: 'Marina Costa' },
  { value: 'rafael', label: 'Rafael Nogueira' },
];

export const Default = () => {
  const [v, setV] = useState('ana');
  return (
    <div className="w-72">
      <Field label="Responsável" htmlFor="ss-1">
        <Select id="ss-1" value={v} onChange={(e) => setV(e.target.value)} options={MEMBERS} />
      </Field>
    </div>
  );
};

export const Open = () => {
  const [v, setV] = useState('');
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.querySelector('select')?.click();
  }, []);
  return (
    <div ref={root} className="w-72" style={{ height: 280 }}>
      <Field label="Quadro" htmlFor="ss-2">
        <Select
          id="ss-2"
          value={v}
          onChange={(e) => setV(e.target.value)}
          placeholder="Nenhum"
          options={[
            { value: 'prazos', label: 'Prazos processuais' },
            { value: 'audiencias', label: 'Audiências' },
            { value: 'adm', label: 'Administrativo' },
          ]}
          onCreate={() => true}
          createLabel="Cadastrar novo quadro"
        />
      </Field>
    </div>
  );
};

export const States = () => (
  <div className="flex w-72 flex-col gap-4">
    <Field label="Coluna" htmlFor="ss-3" required error="Escolha uma coluna.">
      <Select
        id="ss-3"
        invalid
        value=""
        onChange={() => undefined}
        placeholder="Selecione"
        options={MEMBERS}
      />
    </Field>
    <Field label="Coluna (sem quadro)" htmlFor="ss-4">
      <Select id="ss-4" disabled value="" onChange={() => undefined} placeholder="Nenhum" options={[]} />
    </Field>
  </div>
);
