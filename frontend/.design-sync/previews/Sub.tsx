import { Sub, Table } from '@orvya/ui';

export const InCell = () => (
  <Table
    caption="Processos"
    rowKey={(r) => r.id}
    rows={[
      { id: '1', title: 'Ação de cobrança', cnj: '0012345-67.2026.8.26.0100' },
      { id: '2', title: 'Reclamação trabalhista', cnj: '1000456-12.2026.5.02.0011' },
    ]}
    columns={[
      {
        key: 'title',
        header: 'Processo',
        render: (r: { title: string; cnj: string }) => (
          <>
            {r.title}
            <Sub>{r.cnj}</Sub>
          </>
        ),
      },
    ]}
  />
);

export const Standalone = () => (
  <div className="text-sm">
    Maria Aparecida Souza
    <Sub>Cliente desde 03/2024</Sub>
  </div>
);
