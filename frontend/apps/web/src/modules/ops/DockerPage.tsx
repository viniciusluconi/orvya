import { TabPanel } from '@orvya/ui';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { PageHeader, Tabs } from '@orvya/ui';
import { api } from '@/lib/api';
import { dockerBase, isAgentDown, useServers } from './api';
import { AgentDownBanner, ServerSelect } from './components';
import { bytesH } from './fmt';
import { ContainersTab } from './docker/ContainersTab';
import { ImagesTab, NetworksTab, VolumesTab } from './docker/ResourcesTabs';
import { StacksTab } from './docker/StacksTab';

type Tab = 'containers' | 'images' | 'volumes' | 'networks' | 'stacks';
const TABS: { key: Tab; label: string }[] = [
  { key: 'containers', label: 'Contêineres' },
  { key: 'images', label: 'Imagens' },
  { key: 'volumes', label: 'Volumes' },
  { key: 'networks', label: 'Redes' },
  { key: 'stacks', label: 'Stacks' },
];

/** /superadmin/ops/docker (doc 06 §C.7). */
export default function DockerPage() {
  const [sp, setSp] = useSearchParams();
  const servers = useServers();
  const serverId = sp.get('server') || servers.data?.find((x) => x.isPrimary)?.id || 'primary';
  const server = servers.data?.find((x) => x.id === serverId);
  const tab = (TABS.find((t) => t.key === sp.get('tab'))?.key ?? 'containers') as Tab;
  const info = useQuery({
    queryKey: ['ops', 'docker', serverId, 'info'],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ version: string; containers: number; containersRunning: number; images: number; storageDriver: string; df: { imagesSize: number; volumesSize: number } | null }>(`${dockerBase(serverId)}/info`, undefined, { signal }),
    refetchInterval: 30_000,
    retry: (n, e) => !isAgentDown(e) && n < 1,
  });
  const offline = isAgentDown(info.error);
  const set = (k: string, v: string | null) =>
    setSp(
      (prev) => {
        const n = new URLSearchParams(prev);
        if (v) n.set(k, v);
        else n.delete(k);
        return n;
      },
      { replace: true },
    );
  const i = info.data;
  return (
    <div className="stack">
      <PageHeader
        title="Contêineres"
        subtitle={i ? `${server?.name ?? serverId} · ${server?.hostname ?? ''} · Docker ${i.version} · ${i.containersRunning}/${i.containers} contêineres rodando · ${i.images} imagens · ${i.storageDriver}${i.df ? ` · imagens ${bytesH(i.df.imagesSize)}` : ''}` : server ? server.name : undefined}
        actions={<div className="flex flex-wrap items-center gap-2"><ServerSelect servers={servers.data ?? []} value={serverId} onChange={(v) => set('server', v)} /></div>}
      />
      {offline && <AgentDownBanner since={server?.lastSeenAt} />}
      <Tabs<Tab> idPrefix="tabs-dockerpage-1" ariaLabel="Recursos Docker" items={TABS} value={tab} onChange={(k) => set('tab', k === 'containers' ? null : k)} /><TabPanel idPrefix="tabs-dockerpage-1" value={tab}>
      {tab === 'containers' ? (
        <ContainersTab key={serverId} serverId={serverId} offline={offline} />
      ) : tab === 'images' ? (
        <ImagesTab key={serverId} serverId={serverId} offline={offline} />
      ) : tab === 'volumes' ? (
        <VolumesTab key={serverId} serverId={serverId} offline={offline} />
      ) : tab === 'networks' ? (
        <NetworksTab key={serverId} serverId={serverId} offline={offline} />
      ) : (
        <StacksTab key={serverId} serverId={serverId} offline={offline} />
      )}
    </TabPanel></div>
  );
}
