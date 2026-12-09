import { TableCount, Table } from '@orvya/ui';

export const Default = () => <TableCount>134 processos encontrados</TableCount>;

export const AboveTable = () => (
  <div>
    <TableCount>2 contatos</TableCount>
    <Table
      caption="Contatos"
      rowKey={(r) => r.id}
      rows={[
        { id: '1', name: 'Maria Souza', phone: '(11) 98888-7777' },
        { id: '2', name: 'Construtora Horizonte S.A.', phone: '(11) 3222-1100' },
      ]}
      columns={[
        { key: 'name', header: 'Nome', render: (r: { name: string }) => r.name },
        { key: 'phone', header: 'Telefone', render: (r: { phone: string }) => r.phone },
      ]}
    />
  </div>
);
