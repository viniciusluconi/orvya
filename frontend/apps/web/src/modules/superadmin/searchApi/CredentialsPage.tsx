import { Link } from 'react-router-dom';
import { Card, EmptyState, Table, type Column, COLUMN_WIDTH } from '@orvya/ui';
import { QueryState, Status, useData, when, type Test } from './common';
type Credential = {
  key: string;
  label: string;
  kind: string;
  status: string;
  detail: string | null;
  identity: string | null;
  secondFactor: boolean | null;
  expiresAt: string | null;
  usedBy: string[];
  lastTest: Test;
  lastUsedAt: string | null;
  changedAt: string | null;
  editHref: string;
};
export default function CredentialsPage() {
  const q = useData<{ items: Credential[] }>('/credentials');
  const columns: Column<Credential>[] = [
    {
      key: 'name',
      header: 'Credencial',
      render: (r) => (
        <>
          <strong>{r.label}</strong>
          <div>{r.kind}</div>
        </>
      ),
    },
    {
      key: 'status',
      header: 'Situação', width: COLUMN_WIDTH.status,
      render: (r) => (
        <>
          <Status value={r.status} />
          {r.detail && <div>{r.detail}</div>}
        </>
      ),
    },
    {
      key: 'identity',
      header: 'Identificação', width: COLUMN_WIDTH.short,
      render: (r) => (
        <>
          {r.identity ?? '—'}
          {r.secondFactor !== null && <div>{r.secondFactor ? 'Com TOTP' : 'Sem TOTP'}</div>}
          {r.expiresAt && <div>Válida até {r.expiresAt}</div>}
        </>
      ),
    },
    { key: 'used', header: 'Usada por', render: (r) => r.usedBy.join(', ') },
    {
      key: 'test',
      header: 'Último teste', width: COLUMN_WIDTH.dateTime,
      render: (r) =>
        r.lastTest ? (
          <span data-tooltip={r.lastTest.message}>
            {when(r.lastTest.at)} · {r.lastTest.ok ? 'Funcionou' : 'Falhou'}
          </span>
        ) : (
          'Nunca testada'
        ),
    },
    { key: 'last', header: 'Último uso', width: COLUMN_WIDTH.dateTime, render: (r) => when(r.lastUsedAt) },
    { key: 'changed', header: 'Trocada em', width: COLUMN_WIDTH.date, render: (r) => when(r.changedAt) },
    { key: 'edit', header: 'Configurar', width: COLUMN_WIDTH.short, render: (r) => <Link to={r.editHref}>Abrir configuração</Link> },
  ];
  return (
    <Card title="Credenciais da plataforma">
      <p>
        Contas e chaves usadas pelas buscas de todos os escritórios. A tabela mostra identificação mascarada,
        situação e datas. Senhas, certificados e chaves não são exibidos.
      </p>
      <QueryState query={q}>
        <Table caption="Credenciais da plataforma" columns={columns} rows={q.data?.items ?? []} rowKey={(r) => r.key} empty={<EmptyState compact illustration="integrations" title="Nenhuma credencial cadastrada." />} />
      </QueryState>
    </Card>
  );
}
