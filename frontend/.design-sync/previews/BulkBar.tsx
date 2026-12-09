import { useState } from 'react';
import { BulkBar, Table } from '@orvya/ui';

const ROWS = [
  { id: '1', name: 'Maria Souza', phone: '(11) 98888-7777' },
  { id: '2', name: 'Construtora Horizonte S.A.', phone: '(11) 3222-1100' },
  { id: '3', name: 'João Pereira Lima', phone: '(21) 97777-5555' },
];

export const Default = () => (
  <BulkBar
    count={2}
    total={134}
    onSelectAll={() => undefined}
    onClear={() => undefined}
    actions={[
      { label: 'Exportar selecionados' },
      { label: 'Alterar responsável' },
      { separator: true },
      { label: 'Excluir', danger: true },
    ]}
  />
);

export const WithTable = () => {
  const [sel, setSel] = useState<string[]>(['1', '3']);
  return (
    <div>
      <BulkBar
        count={sel.length}
        total={ROWS.length}
        onSelectAll={() => setSel(ROWS.map((r) => r.id))}
        onClear={() => setSel([])}
        actions={[{ label: 'Exportar selecionados' }]}
      />
      <Table
        caption="Contatos"
        selectable
        selected={sel}
        onSelectedChange={setSel}
        rowKey={(r) => r.id}
        rows={ROWS}
        columns={[
          { key: 'name', header: 'Nome', render: (r: { name: string }) => r.name },
          { key: 'phone', header: 'Telefone', render: (r: { phone: string }) => r.phone },
        ]}
      />
    </div>
  );
};
