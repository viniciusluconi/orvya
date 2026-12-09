import { useState } from 'react';
import { Table, Badge, COLUMN_WIDTH } from '@orvya/ui';

type Matter = {
  id: string;
  title: string;
  client: string;
  status: 'active' | 'archived';
  value: string;
  date: string;
};

const ROWS: Matter[] = [
  {
    id: '1',
    title: 'Ação de cobrança – Mercado Bom Preço',
    client: 'Mercado Bom Preço Ltda.',
    status: 'active',
    value: 'R$ 15.800,00',
    date: '15/09/2026',
  },
  {
    id: '2',
    title: 'Reclamação trabalhista – João Pereira',
    client: 'João Pereira Lima',
    status: 'active',
    value: 'R$ 42.350,00',
    date: '02/10/2026',
  },
  {
    id: '3',
    title: 'Revisão contratual – Construtora Horizonte',
    client: 'Construtora Horizonte S.A.',
    status: 'archived',
    value: 'R$ 8.900,00',
    date: '21/06/2026',
  },
];

const columns = [
  {
    key: 'title',
    header: 'Processo',
    width: COLUMN_WIDTH.primary,
    sortable: true,
    render: (r: Matter) => r.title,
  },
  { key: 'client', header: 'Cliente', width: COLUMN_WIDTH.secondary, render: (r: Matter) => r.client },
  {
    key: 'status',
    header: 'Situação',
    render: (r: Matter) =>
      r.status === 'active' ? <Badge tone="success">Ativo</Badge> : <Badge tone="neutral">Arquivado</Badge>,
  },
  { key: 'date', header: 'Distribuído em', width: COLUMN_WIDTH.date, render: (r: Matter) => r.date },
  {
    key: 'value',
    header: 'Valor da causa',
    align: 'right' as const,
    width: COLUMN_WIDTH.money,
    render: (r: Matter) => r.value,
  },
];

export const Default = () => (
  <Table
    caption="Processos"
    rowKey={(r) => r.id}
    rows={ROWS}
    columns={columns}
    sort={{ key: 'title', dir: 'asc' }}
    onSort={() => undefined}
  />
);

export const Selectable = () => {
  const [selected, setSelected] = useState<string[]>(['2']);
  return (
    <Table
      caption="Processos"
      selectable
      selected={selected}
      onSelectedChange={setSelected}
      rowKey={(r) => r.id}
      rows={ROWS}
      columns={columns}
    />
  );
};

export const Loading = () => (
  <Table caption="Processos" loading rowKey={(r) => r.id} rows={[]} columns={columns} />
);

export const Empty = () => (
  <Table
    caption="Processos"
    rowKey={(r) => r.id}
    rows={[]}
    columns={columns}
    empty="Nenhum processo encontrado com os filtros atuais."
  />
);
