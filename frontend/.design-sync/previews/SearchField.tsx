import { useState } from 'react';
import { SearchField, FilterButton, type FilterGroup } from '@orvya/ui';

// Barra das listagens: os filtros da página reunidos num só botão (FilterButton), antes da busca de 300 px.
const GROUPS: FilterGroup[] = [
  {
    key: 'area',
    title: 'Área',
    multiple: true,
    options: [
      { value: 'civel', label: 'Cível' },
      { value: 'trabalhista', label: 'Trabalhista' },
      { value: 'tributario', label: 'Tributário' },
    ],
  },
  {
    key: 'responsible',
    title: 'Responsável',
    allLabel: 'Todos os responsáveis',
    options: [
      { value: 'ana', label: 'Ana Lima' },
      { value: 'joao', label: 'João Pereira' },
    ],
  },
];

export const Default = () => {
  const [q, setQ] = useState('');
  return (
    <SearchField
      inputLabel="Pesquisar processos"
      placeholder="Pesquisar processos"
      value={q}
      onChange={setQ}
    />
  );
};

export const WithFilters = () => {
  const [q, setQ] = useState('cobrança');
  const [filters, setFilters] = useState<Record<string, string>>({ area: 'civel', responsible: '' });
  return (
    <SearchField
      inputLabel="Pesquisar processos"
      value={q}
      onChange={setQ}
      onClear={() => setQ('')}
      filters={
        <FilterButton title="Filtros dos processos" groups={GROUPS} value={filters} onApply={setFilters} />
      }
    />
  );
};

export const WithTerm = () => {
  const [q, setQ] = useState('Mercado Bom Preço');
  return <SearchField inputLabel="Pesquisar contatos" value={q} onChange={setQ} onClear={() => setQ('')} />;
};
