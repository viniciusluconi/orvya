import { TabPanel } from '@orvya/ui';
import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Icon, Button, Card, Dropdown, PageHeader, Skeleton, Tabs, useConfirm, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { OPS, useOpsPerms, useServers } from './api';
import { ErrorCard, ServerSelect } from './components';
import { AddServerModal } from './server/AddServerModal';
import { EditServerModal } from './server/EditServerModal';
import { ChecksTab } from './server/ChecksTab';
import { DisksTab, NetworkTab } from './server/DisksNetTab';
import { LogsTab } from './server/LogsTab';
import { OperationsTab } from './server/OperationsTab';
import { OverviewTab } from './server/OverviewTab';
import { ProcessesTab, ServicesTab } from './server/ProcessesServicesTab';

import { AddButton } from '@/components/AddButton';
type TabKey = 'overview' | 'processes' | 'services' | 'disks' | 'network' | 'logs' | 'checks' | 'operations';
const TABS: { key: TabKey; label: string }[] = [
  { key: 'overview', label: 'Visão geral' },
  { key: 'processes', label: 'Processos' },
  { key: 'services', label: 'Serviços' },
  { key: 'disks', label: 'Discos' },
  { key: 'network', label: 'Rede' },
  { key: 'logs', label: 'Logs' },
  { key: 'checks', label: 'Checagens HTTP' },
  { key: 'operations', label: 'Operações' },
];

/** /superadmin/ops/servers e /superadmin/ops/servers/:id (doc 06 §B.8). */
export default function ServerPage() {
  const params = useParams();
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const { canWrite } = useOpsPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const servers = useServers();
  const tab = (TABS.find((t) => t.key === sp.get('tab'))?.key ?? 'overview') as TabKey;
  const list = servers.data ?? [];
  const id = params.id ?? list.find((x) => x.isPrimary)?.id ?? list[0]?.id ?? 'primary';
  const server = list.find((x) => x.id === id);
  const remove = useMutation({
    mutationFn: () => api.del(`${OPS}/servers/${id}`),
    onMutate: () => toast.loading('Removendo servidor…'),
    onSuccess: (_r, _v, toastId) => {
      toast.success('Servidor removido.', { id: toastId });
      qc.invalidateQueries({ queryKey: ['ops', 'servers'] });
      navigate('/superadmin/ops/servers');
    },
    onError: (e, _v, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });

  return (
    <div className="stack">
      <PageHeader
        title="Servidores"
        subtitle={server ? `${server.name} · desempenho e disponibilidade.` : 'Acompanhe a infraestrutura e os serviços da plataforma.'}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ServerSelect servers={list} value={id} onChange={(v) => navigate(`/superadmin/ops/servers/${v}${tab !== 'overview' ? `?tab=${tab}` : ''}`)} />
            {canWrite && (
              <AddButton label="Adicionar servidor" onClick={() => setAdding(true)} />
            )}
            {canWrite && server && (
              <Dropdown
                align="end"
                trigger={(p) => (
                  <Button {...p} variant="ghost" aria-label="Mais ações" size="icon">
                    <Icon name="more_vert" size={16} />
                  </Button>
                )}
                items={[
                  { label: 'Editar servidor', onClick: () => setEditing(true) },
                  {
                    label: 'Remover servidor',
                    danger: true,
                    hidden: server.isPrimary,
                    onClick: async () => {
                      if (await confirm({ title: 'Remover servidor?', message: `${server.name} e suas métricas serão removidos do painel.`, danger: true, confirmLabel: 'Remover' })) remove.mutate();
                    },
                  },
                ]}
              />
            )}
          </div>
        }
      />
      <Tabs<TabKey> idPrefix="tabs-serverpage-1"
        ariaLabel="Abas do servidor"
        items={TABS}
        value={tab}
        onChange={(k) =>
          setSp(
            (prev) => {
              const n = new URLSearchParams(prev);
              if (k === 'overview') n.delete('tab');
              else n.set('tab', k);
              return n;
            },
            { replace: true },
          )
        }
      /><TabPanel idPrefix="tabs-serverpage-1" value={tab}>
      {servers.isError ? (
        <ErrorCard error={servers.error} onRetry={servers.refetch} />
      ) : servers.isLoading ? (
        <Card>
          <Skeleton height={24} count={6} />
        </Card>
      ) : !server ? (
        <ErrorCard error={new Error('Servidor não encontrado.')} />
      ) : tab === 'overview' ? (
        <OverviewTab server={server} />
      ) : tab === 'processes' ? (
        <ProcessesTab server={server} />
      ) : tab === 'services' ? (
        <ServicesTab server={server} />
      ) : tab === 'disks' ? (
        <DisksTab server={server} />
      ) : tab === 'network' ? (
        <NetworkTab server={server} />
      ) : tab === 'logs' ? (
        <LogsTab server={server} />
      ) : tab === 'checks' ? (
        <ChecksTab />
      ) : (
        <OperationsTab server={server} />
      )}
      {editing && server && <EditServerModal server={server} onClose={() => setEditing(false)} />}
      {adding && (
        <AddServerModal
          onClose={() => setAdding(false)}
          onSaved={(srv) => {
            setAdding(false);
            qc.invalidateQueries({ queryKey: ['ops', 'servers'] });
            navigate(`/superadmin/ops/servers/${srv.id}`);
          }}
        />
      )}
    </TabPanel></div>
  );
}
