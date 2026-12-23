import { BulkTable as Table } from '@/components/BulkTable';
import { ErrorCard } from '@/components/ErrorCard';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Icon,
  Button,
  EmptyState,
  IconButton,
  PageHeader,
  useConfirm,
  useToast,
  COLUMN_WIDTH,
} from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { AdminTabs } from '@/modules/admin/AdminTabs';

interface WorkflowRow {
  id: string;
  title: string;
  description: string | null;
  stepCount: number;
}

/** Workflows — modelos de atividades (doc 01 §3.6). */
export default function WorkflowsListPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const perms = usePerms();
  const canManage = perms.can('admin.access') && !perms.readOnly;
  const q = useQuery({
    queryKey: ['workflows'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<WorkflowRow[]>('/workflows', undefined, { signal }),
  });
  const create = canManage && (
    <Button icon={<Icon name="plus" />} onClick={() => navigate('/app/workflows/new')}>
      Criar workflow
    </Button>
  );
  // Nas abas das Configurações (administradores), a aba já nomeia a tela: sem o título repetido logo abaixo. Quem não
  // administra o escritório não vê as abas e fica com o título da página.
  const header = perms.can('admin.access') ? (
    <AdminTabs active="workflows" />
  ) : (
    <PageHeader title="Workflows" />
  );
  const remove = async (w: WorkflowRow) => {
    if (
      !(await confirm({
        title: `Excluir o workflow "${w.title}"?`,
        message: 'As atividades já criadas a partir dele não serão afetadas.',
        confirmLabel: 'Excluir mesmo assim',
        danger: true,
      }))
    )
      return;
    const toastId = toast.loading('Excluindo workflow…');
    try {
      await api.del(`/workflows/${w.id}`);
      toast.success('O workflow foi excluído.', { id: toastId });
      qc.invalidateQueries({ queryKey: ['workflows'] });
    } catch (e) {
      toast.error(errorMessage(e), { id: toastId });
    }
  };
  if (q.data && !q.data.length)
    return (
      <>
        {header}
        <EmptyState
          illustration="workflow"
          title={canManage ? 'Você ainda não possui workflows' : 'O escritório ainda não possui workflows'}
          description={
            canManage
              ? 'Crie listas de atividades predefinidas.'
              : 'Os administradores do escritório criam os workflows.'
          }
          action={create}
        />
      </>
    );
  return (
    <>
      {header}
      {/* A ação fica acima da tabela, à direita, como nas outras abas das Configurações (ex.: Tabelas). */}
      {create && <div className="mb-4 flex justify-end">{create}</div>}
      <Table<WorkflowRow>
        onBulkComplete={() => qc.invalidateQueries({ queryKey: ['workflows'] })}
        bulkActions={
          canManage
            ? [
                {
                  label: 'Excluir workflows',
                  one: 'Excluir workflow',
                  danger: true,
                  confirmation:
                    'Os modelos selecionados serão excluídos. Atividades já criadas não serão afetadas.',
                  run: (row) => api.del(`/workflows/${row.id}`),
                },
              ]
            : undefined
        }
        caption="Workflows do escritório"
        loading={q.isLoading || q.isPlaceholderData}
        error={q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : undefined}
        rows={q.data ?? []}
        rowKey={(r) => r.id}
        onRowClick={canManage ? (r) => navigate(`/app/workflows/${r.id}`) : undefined}
        columns={[
          {
            key: 'title',
            header: 'Título',
            width: COLUMN_WIDTH.primary,
            render: (r) => <span className="list-title">{r.title}</span>,
          },
          {
            key: 'description',
            header: 'Descrição',
            render: (r) => <span className="muted">{r.description || '—'}</span>,
          },
          {
            key: 'steps',
            header: 'Atividades',
            width: COLUMN_WIDTH.number,
            render: (r) => <span className="tabular">{r.stepCount}</span>,
          },
        ]}
        actions={
          canManage
            ? (r) => (
                <>
                  <IconButton
                    label="Editar"
                    variant="ghost"
                    onClick={() => navigate(`/app/workflows/${r.id}`)}
                    size="icon-sm"
                  >
                    <Icon name="edit" />
                  </IconButton>
                  <IconButton label="Excluir" variant="ghost" onClick={() => remove(r)} size="icon-sm">
                    <Icon name="trash-alt" />
                  </IconButton>
                </>
              )
            : undefined
        }
      />
    </>
  );
}
