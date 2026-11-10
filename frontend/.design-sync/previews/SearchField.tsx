import { useState } from 'react';
import { SearchField, MultiSelectFilter, Button, Icon } from '@orvya/ui';

export const Collapsed = () => {
  const [q, setQ] = useState('');
  return <SearchField inputLabel="Pesquisar processos" placeholder="Pesquisar processos" value={q} onChange={setQ} />;
};

export const WithFilters = () => {
  const [q, setQ] = useState('cobrança');
  const [areas, setAreas] = useState<string[]>(['civel']);
  return (
    <SearchField
      inputLabel="Pesquisar processos"
      value={q}
      onChange={setQ}
      onClear={() => setQ('')}
      filters={<MultiSelectFilter label="Área" value={areas} onChange={setAreas} options={[{ value: 'civel', label: 'Cível' }, { value: 'trabalhista', label: 'Trabalhista' }, { value: 'tributario', label: 'Tributário' }]} />}
      actions={<Button variant="filter" iconRight={<Icon name="keyboard_arrow_down" size={20} />}>Responsável</Button>}
    />
  );
};

export const Expanded = () => {
  const [q, setQ] = useState('Mercado Bom Preço');
  return <SearchField inputLabel="Pesquisar contatos" value={q} onChange={setQ} onClear={() => setQ('')} />;
};
