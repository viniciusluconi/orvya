import { useQuery } from '@tanstack/react-query';
import { Icon, Button, EmptyState, Skeleton, Table, useToast, type Column, COLUMN_WIDTH } from '@orvya/ui';
import { api } from '@/lib/api';
import { bytes, dateTime } from '@/lib/format';
import { ErrorCard, StatusBadge, useSaPerms } from '../../ui';
import type { TenantDetail } from '../../components/TenantActionModal';

interface ExportRow {
  id: string;
  status: string;
  progressPct: number;
  sizeBytes: string | number | null;
  includeFiles: boolean;
  requestedBy: { id: string; name: string } | null;
  createdAt: string;
  finishedAt: string | null;
  expiresAt: string | null;
  error: string | null;
}

export function ExportsTab({ t, onRequest }: { t: TenantDetail; onRequest: () => void }) {
  const perms = useSaPerms();
  const toast = useToast();
  const q = useQuery({
    queryKey: ['sa', 'tenant', t.id, 'exports'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<ExportRow[]>(`/superadmin/tenants/${t.id}/exports`, undefined, { signal }),
    refetchInterval: (qq) =>
      (qq.state.data ?? []).some((e) => e.status === 'QUEUED' || e.status === 'RUNNING') ? 3000 : false,
  });
  const cols: Column<ExportRow>[] = [
    {
      key: 'created',
      header: 'Solicitado em',
      width: COLUMN_WIDTH.date,
      render: (e) => dateTime(e.createdAt),
    },
    {
      key: 'by',
      header: 'Solicitado por',
      width: COLUMN_WIDTH.person,
      render: (e) => e.requestedBy?.name ?? '—',
    },
    {
      key: 'status',
      header: 'Status',
      width: COLUMN_WIDTH.status,
      render: (e) => (
        <span>
          {<StatusBadge status={e.status} kind="generic" />}{' '}
          {e.status === 'RUNNING' ? `${e.progressPct}%` : ''}
          {e.error ? <span className="muted"> {e.error}</span> : null}
        </span>
      ),
    },
    {
      key: 'size',
      header: 'Tamanho',
      width: COLUMN_WIDTH.number,
      render: (e) => (e.sizeBytes ? bytes(Number(e.sizeBytes)) : '—'),
    },
    {
      key: 'files',
      header: 'Arquivos',
      width: COLUMN_WIDTH.number,
      render: (e) => (e.includeFiles ? 'Sim' : 'Não'),
    },
    {
      key: 'exp',
      header: 'Expira em',
      width: COLUMN_WIDTH.date,
      render: (e) => (e.expiresAt ? dateTime(e.expiresAt) : '—'),
    },
  ];
  return (
    <>
      {perms.canWrite && (
        <div className="mb-5 text-right">
          <Button onClick={onRequest}>Solicitar exportação</Button>
        </div>
      )}
      {q.isError ? (
        <ErrorCard error={q.error} onRetry={q.refetch} />
      ) : !q.data ? (
        <Skeleton count={3} />
      ) : q.data.length === 0 ? (
        <EmptyState compact illustration="export" title="Nenhuma exportação solicitada" />
      ) : (
        <Table
          caption="Exportações do escritório"
          columns={cols}
          rows={q.data}
          rowKey={(e) => e.id}
          actions={(e) =>
            perms.canWrite && e.status === 'DONE' && (!e.expiresAt || new Date(e.expiresAt) > new Date()) ? (
              <Button
                variant="link"
                size="sm"
                icon={<Icon name="download" />}
                onClick={() =>
                  toast
                    .promise(
                      api.download(
                        `/superadmin/exports/${e.id}/download`,
                        undefined,
                        `orvya-export-${t.slug}.zip`,
                      ),
                      { loading: 'Preparando o download da exportação…', success: 'Exportação baixada.' },
                    )
                    .catch(() => undefined)
                }
              >
                Baixar
              </Button>
            ) : null
          }
        />
      )}
    </>
  );
}
