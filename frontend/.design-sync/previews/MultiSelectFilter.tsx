import { useEffect, useRef, useState } from 'react';
import { MultiSelectFilter, Icon } from '@orvya/ui';

const TYPES = [
  { value: 'TASK', label: 'Tarefa' },
  { value: 'EVENT', label: 'Evento' },
  { value: 'HEARING', label: 'Audiência' },
  { value: 'DEADLINE', label: 'Prazo' },
];

export const Toolbar = () => {
  const [people, setPeople] = useState<string[]>(['ana']);
  const [types, setTypes] = useState<string[]>([]);
  return (
    <div className="page-toolbar">
      <MultiSelectFilter
        icon={<Icon name="user" size={18} />}
        label="Responsável"
        title="Responsáveis"
        value={people}
        onChange={setPeople}
        options={[
          { value: 'ana', label: 'Ana Lima' },
          { value: 'joao', label: 'João Pereira' },
          { value: 'marina', label: 'Marina Costa' },
        ]}
      />
      <MultiSelectFilter label="Tipos" title="Tipos" value={types} onChange={setTypes} options={TYPES} />
    </div>
  );
};

export const Open = () => {
  const [types, setTypes] = useState<string[]>(['TASK', 'DEADLINE']);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.querySelector('button')?.click();
  }, []);
  return (
    <div ref={root} className="page-toolbar" style={{ height: 320, alignItems: 'flex-start' }}>
      <MultiSelectFilter label="Tipos" title="Tipos" value={types} onChange={setTypes} options={TYPES} />
    </div>
  );
};
