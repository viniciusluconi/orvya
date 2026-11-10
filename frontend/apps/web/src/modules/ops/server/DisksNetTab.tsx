import { Card, Skeleton, Table, type Column, COLUMN_WIDTH } from '@orvya/ui';
import { isAgentDown, type Iface, type Mount, type ServerRow } from '../api';
import { AgentDownBanner, ErrorCard, PctBar } from '../components';
import { bps, bytesH, pct } from '../fmt';
import { useCurrent } from './OverviewTab';

export function DisksTab({ server }: { server: ServerRow }) {
  const cur = useCurrent(server.id);
  if (isAgentDown(cur.error)) return <AgentDownBanner since={server.lastSeenAt} />;
  if (cur.isError) return <ErrorCard error={cur.error} onRetry={cur.refetch} />;
  const cols: Column<Mount>[] = [
    { key: 'mount', header: 'Mount', render: (m) => <strong>{m.mount}</strong> },
    { key: 'fs', header: 'Sistema de arquivos', width: COLUMN_WIDTH.short, render: (m) => `${m.fs}${m.device ? ` (${m.device})` : ''}` },
    { key: 'total', header: 'Tamanho', width: COLUMN_WIDTH.number, align: 'right', render: (m) => bytesH(m.total) },
    { key: 'used', header: 'Usado', width: COLUMN_WIDTH.number, align: 'right', render: (m) => bytesH(m.used) },
    { key: 'free', header: 'Livre', width: COLUMN_WIDTH.number, align: 'right', render: (m) => bytesH(m.free ?? m.total - m.used) },
    { key: 'pct', header: '%', width: 200, render: (m) => <PctBar value={pct(m.used, m.total)} warn={85} bad={95} /> },
    { key: 'inodes', header: 'Inodes %', width: 180, render: (m) => (m.inodesTotal ? <PctBar value={pct(m.inodesUsed, m.inodesTotal)} /> : '—') },
  ];
  return <Card>{cur.isLoading ? <Skeleton height={20} count={4} /> : <Table columns={cols} rows={cur.data?.mounts ?? []} rowKey={(m) => m.mount} empty="Nenhum sistema de arquivos encontrado." />}</Card>;
}

export function NetworkTab({ server }: { server: ServerRow }) {
  const cur = useCurrent(server.id);
  if (isAgentDown(cur.error)) return <AgentDownBanner since={server.lastSeenAt} />;
  if (cur.isError) return <ErrorCard error={cur.error} onRetry={cur.refetch} />;
  const cols: Column<Iface>[] = [
    { key: 'name', header: 'Nome', render: (i) => <strong>{i.name}</strong> },
    { key: 'rx', header: 'Recebido (rx)', width: COLUMN_WIDTH.number, align: 'right', render: (i) => bps(i.rxBps) },
    { key: 'tx', header: 'Enviado (tx)', width: COLUMN_WIDTH.number, align: 'right', render: (i) => bps(i.txBps) },
    { key: 'err', header: 'Erros (rx/tx)', width: COLUMN_WIDTH.number, align: 'right', render: (i) => `${i.rxErrors ?? 0} / ${i.txErrors ?? 0}` },
  ];
  return (
    <Card meta="Médias dos últimos 60 s (interfaces lo e veth* são ignoradas).">
      {cur.isLoading ? <Skeleton height={20} count={4} /> : <Table columns={cols} rows={cur.data?.ifaces ?? []} rowKey={(i) => i.name} empty="Nenhuma interface." />}
    </Card>
  );
}
