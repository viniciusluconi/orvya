import { Link } from 'react-router-dom';
import { Button, Card, EmptyState, Table, type Column, COLUMN_WIDTH } from '@orvya/ui';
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
        <span className="block lg:min-w-48">
          <span className="block font-medium">{r.label}</span>
          <span className="block text-xs text-muted-foreground">{r.kind}</span>
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Situação',
      width: COLUMN_WIDTH.status,
      render: (r) => (
        <span className="block">
          <Status value={r.status} />
          {r.detail && <span className="mt-0.5 block text-xs text-muted-foreground">{r.detail}</span>}
        </span>
      ),
    },
    {
      key: 'identity',
      header: 'Identificação',
      render: (r) => (
        <span className="block">
          <span className="block">{r.identity ?? '—'}</span>
          {(r.secondFactor !== null || r.expiresAt) && (
            <span className="block text-xs text-muted-foreground">
              {[
                r.secondFactor === null ? null : r.secondFactor ? 'Com TOTP' : 'Sem TOTP',
                r.expiresAt ? `Válida até ${r.expiresAt}` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
        </span>
      ),
    },
    { key: 'used', header: 'Usada por', hideBelow: 'lg', render: (r) => r.usedBy.join(', ') },
    {
      key: 'test',
      header: 'Último teste',
      width: 180,
      render: (r) =>
        r.lastTest ? (
          <span className="block" title={r.lastTest.message}>
            <span className={r.lastTest.ok ? 'block' : 'block text-destructive'}>
              {r.lastTest.ok ? 'Funcionou' : 'Falhou'}
            </span>
            <span className="block whitespace-nowrap text-xs text-muted-foreground">
              {when(r.lastTest.at)}
            </span>
          </span>
        ) : (
          <span className="text-muted-foreground">Nunca testada</span>
        ),
    },
    {
      key: 'last',
      header: 'Último uso',
      width: COLUMN_WIDTH.dateTime,
      hideBelow: 'xl',
      render: (r) => <span className="whitespace-nowrap">{when(r.lastUsedAt)}</span>,
    },
    {
      key: 'changed',
      header: 'Trocada em',
      width: COLUMN_WIDTH.dateTime,
      hideBelow: 'xl',
      render: (r) => <span className="whitespace-nowrap">{when(r.changedAt)}</span>,
    },
  ];
  return (
    <Card title="Credenciais da plataforma" flush>
      <QueryState query={q}>
        <Table
          caption="Credenciais da plataforma"
          columns={columns}
          rows={q.data?.items ?? []}
          rowKey={(r) => r.key}
          actionsVisibility="always"
          actions={(r) => (
            <Button variant="outline" size="sm" asChild>
              <Link to={r.editHref} className="no-underline">
                Configurar
              </Link>
            </Button>
          )}
          empty={<EmptyState compact illustration="integrations" title="Nenhuma credencial cadastrada" />}
        />
      </QueryState>
    </Card>
  );
}
