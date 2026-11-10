import { ChartTooltip, ChartTooltipContent, ChartLegend, ChartLegendContent, ChartContainer, type ChartConfig } from '@orvya/ui/shadcn/chart';
import { Card as StatCardRoot } from '@orvya/ui/shadcn/card';
import type React from 'react';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Area, AreaChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import { Icon, Badge, Banner, Button, Card, EmptyState, Segmented, Skeleton } from '@orvya/ui';
import { OPS_RANGE_LABEL, OPS_RANGES } from '@orvya/shared';
import { api } from '@/lib/api';
import { OPS, isAgentDown, useFiringCount, type CurrentMetrics, type MetricsHistory, type ServerRow } from '../api';
import { AgentDownBanner, ErrorCard, StatCard } from '../components';
import { agoShort, bps, bytesH, chartTime, duration, mbps, pct, pctH } from '../fmt';

type Range = (typeof OPS_RANGES)[number];
const SERIES = ['var(--primary-text)', 'var(--color-emerald-600)', 'var(--color-violet-600)', 'var(--color-orange-600)', 'var(--color-cyan-600)', 'var(--color-rose-600)'];
const usageTone = (value: number | null | undefined, warn = 75, bad = 90) => value == null || !Number.isFinite(value) ? undefined : value >= bad ? 'bad' : value >= warn ? 'warn' : 'ok';

export function useCurrent(serverId: string, paused = false) {
  return useQuery({
    queryKey: ['ops', 'current', serverId],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<CurrentMetrics>(`${OPS}/servers/${serverId}/metrics/current`, undefined, { signal }),
    refetchInterval: paused ? false : 60_000,
    retry: (n, e) => !isAgentDown(e) && n < 2,
  });
}

export function OverviewTab({ server }: { server: ServerRow }) {
  const [range, setRange] = useState<Range>('1h');
  const [paused, setPaused] = useState(false);
  const cur = useCurrent(server.id, paused);
  const hist = useQuery({
    queryKey: ['ops', 'history', server.id, range],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<MetricsHistory>(`${OPS}/servers/${server.id}/metrics`, { range }, { signal }),
    refetchInterval: paused ? false : 60_000,
    placeholderData: (p) => p,
  });
  const firing = useFiringCount();
  const down = isAgentDown(cur.error) || server.status === 'UNREACHABLE';
  const last = hist.data?.points[hist.data.points.length - 1];
  const m = cur.data;
  const cpuCount = m?.cpuCount || server.cpuCount || 1;
  const worst = m?.mounts.length ? [...m.mounts].sort((a, b) => pct(b.used, b.total) - pct(a.used, a.total))[0] : null;
  const phys = (m?.ifaces ?? []).filter((i) => !/^(lo$|veth|docker|br-|virbr)/.test(i.name));
  const rx = phys.reduce((a, i) => a + i.rxBps, 0);
  const tx = phys.reduce((a, i) => a + i.txBps, 0);
  const collectedAt = m?.at ?? last?.at;
  const collectedTime = collectedAt ? Date.parse(collectedAt) : NaN;
  const stale = !!collectedAt && (!Number.isFinite(collectedTime) || Date.now() - collectedTime > 180_000);
  const fresh = !!m && !down && !cur.isError && !stale && server.isActive;
  const cpuPct = m?.cpuPct ?? last?.cpuPct;
  const memPct = m && m.mem.total > 0 ? pct(m.mem.used, m.mem.total) : last?.memPct;
  const diskPct = worst && worst.total > 0 ? pct(worst.used, worst.total) : last?.diskPct;
  const loadPct = m ? (m.load['1'] / cpuCount) * 100 : undefined;
  const agentLabel = !server.isActive ? 'Desativado' : down ? 'Offline' : cur.isError ? 'Falha na coleta' : !m ? 'Aguardando coleta' : stale ? 'Coleta atrasada' : 'Online';
  const agentTone = !server.isActive || down || cur.isError ? 'bad' : !m || stale ? 'warn' : 'ok';
  const firingCount = (firing.data ?? []).filter((r) => r.state === 'FIRING').length;
  const long = range !== '1h' && range !== '6h' && range !== '24h' ? true : range === '24h';

  const points = useMemo(
    () =>
      (hist.data?.points ?? []).map((p) => ({
        ...p,
        t: chartTime(p.at, long),
        rx: mbps(p.netRxBps),
        tx: mbps(p.netTxBps),
        ...Object.fromEntries(Object.entries(p.mounts ?? {}).map(([k, v]) => [`m:${k}`, v])),
      })),
    [hist.data, long],
  );
  const mountKeys = useMemo(() => [...new Set((hist.data?.points ?? []).flatMap((p) => Object.keys(p.mounts ?? {})))], [hist.data]);

  return (
    <div className="stack">
      {down && <AgentDownBanner since={server.lastSeenAt} />}
      {cur.isError && !down && <ErrorCard error={cur.error} onRetry={cur.refetch} />}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4">
        <div className="min-w-0">
          <p className="m-0 font-normal [overflow-wrap:anywhere]">{server.hostname}</p>
          <p className="m-0 mt-1 text-xs text-muted-foreground">{server.os ?? 'Sistema não informado'}{server.agentVersion ? ` · Monitoramento v${server.agentVersion}` : ''}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={paused ? 'warning' : 'info'}>{paused ? 'Atualização pausada' : 'Atualização a cada minuto'}</Badge>
          <span className="text-xs text-muted-foreground">{collectedAt ? `Última coleta ${agoShort(collectedAt)}` : 'Sem coleta disponível'}</span>
        </div>
      </div>
      {stale && !down && <Banner tone="warning" title="Métricas desatualizadas">A última coleta tem mais de 3 minutos. Os indicadores mostram a última leitura disponível.</Banner>}
      {cur.isLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <StatCardRoot key={i} className="min-w-0 gap-3 p-4">
              <Skeleton height={14} width="60%" />
              <Skeleton height={26} width="80%" />
            </StatCardRoot>
          ))}
        </div>
      ) : (
        <>
          <section aria-label="Disponibilidade" className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <StatCard label="Monitoramento do servidor" icon={<Icon name="power" size={16} />} value={agentLabel} tone={agentTone} sub={m?.at || server.lastSeenAt ? `Último contato ${agoShort(m?.at ?? server.lastSeenAt)}` : 'Nenhum contato registrado'} />
            <StatCard label="Tempo em atividade" icon={<Icon name="schedule" size={16} />} dim={!!m && !fresh} value={duration(m?.uptimeSeconds)} sub="Desde a última inicialização do servidor" />
            <StatCard label="Alertas da plataforma" icon={<Icon name="monitor_heart" size={16} />} value={firing.data ? firingCount : '—'} tone={firing.data ? (firingCount ? 'bad' : 'ok') : undefined} sub={<Link to="/superadmin/ops/alerts" className="underline underline-offset-4">{firing.isError ? 'Falha ao consultar alertas' : firing.data ? (firingCount ? 'Ver alertas disparados · escopo global' : 'Nenhum disparado · escopo global') : 'Consultando alertas…'}</Link>} />
          </section>
          <section aria-labelledby="server-resources-title" className="stack-sm">
            <h2 id="server-resources-title" className="m-0 text-sm font-semibold">Utilização dos recursos</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard label="CPU" icon={<Icon name="memory" size={16} />} dim={!!collectedAt && !fresh} value={pctH(cpuPct)} tone={usageTone(cpuPct)} progress={cpuPct} sub={`${cpuCount} núcleo(s) · atenção a partir de 75%`} />
              <StatCard label="Memória" icon={<Icon name="memory_alt" size={16} />} dim={!!collectedAt && !fresh} value={pctH(memPct)} tone={usageTone(memPct, 80, 90)} progress={memPct} sub={m ? `${bytesH(m.mem.used)} de ${bytesH(m.mem.total)} · swap ${bytesH(m.swap.used)}` : 'Sem leitura de capacidade'} />
              <StatCard label="Disco" icon={<Icon name="hard_drive" size={16} />} dim={!!collectedAt && !fresh} value={pctH(diskPct)} tone={usageTone(diskPct, 85, 95)} progress={diskPct} sub={worst ? `${worst.mount} · ${bytesH(worst.free ?? Math.max(0, worst.total - worst.used))} livres de ${bytesH(worst.total)}` : 'Nenhum volume informado'} />
              <StatCard label="Carga do sistema" icon={<Icon name="speed" size={16} />} dim={!!collectedAt && !fresh} value={m ? m.load['1'].toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : '—'} tone={usageTone(loadPct, 100, 150)} sub={m ? `5 min: ${m.load['5'].toFixed(2)} · 15 min: ${m.load['15'].toFixed(2)} · capacidade: ${cpuCount}` : 'Médias de 1, 5 e 15 minutos'} />
            </div>
          </section>
          <section aria-label="Rede e contêineres" className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <StatCard label="Tráfego de rede" icon={<Icon name="lan" size={16} />} dim={!!m && !fresh} value={m ? <><Icon name="arrow_downward" size={18} aria-label="Recebido" />{bps(rx)}</> : '—'} sub={m ? <>Enviado: {bps(tx)} · soma das interfaces externas</> : 'Sem leitura de tráfego'} />
            <StatCard label="Contêineres em execução" icon={<Icon name="deployed_code" size={16} />} dim={!!m && !fresh} value={m?.containers ? `${m.containers.running} de ${m.containers.total}` : '—'} sub={m?.containers ? `${m.containers.total - m.containers.running} ${m.containers.total - m.containers.running === 1 ? 'parado' : 'parados'} · veja os detalhes em Contêineres (Docker)` : 'Nenhuma informação recebida do Docker'} />
          </section>
        </>
      )}

      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <Segmented<Range> ariaLabel="Intervalo" value={range} onChange={setRange} options={OPS_RANGES.map((r) => ({ value: r, label: OPS_RANGE_LABEL[r] }))} />
        <span className="spacer" />
        {hist.data && <span className="muted small">Resolução: {hist.data.resolution === 'RAW' ? '1 min' : hist.data.resolution === '5M' ? '5 min' : '1 h'}</span>}
        <Button variant="outline" size="sm" icon={paused ? <Icon name="play_arrow" size={14} /> : <Icon name="pause" size={14} />} onClick={() => setPaused((p) => !p)}>
          {paused ? 'Retomar' : 'Pausar'} atualização
        </Button>
      </div>

      {hist.isError ? (
        <ErrorCard error={hist.error} onRetry={hist.refetch} />
      ) : hist.isLoading ? (
        <Card>
          <Skeleton height={200} />
        </Card>
      ) : !points.length ? (
        <Card>
          <EmptyState compact title="Aguardando a primeira coleta (até 1 minuto)." illustration={null} />
        </Card>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(420px,100%),1fr))] gap-4 max-[768px]:grid-cols-1">
          <ChartCard title="CPU %" config={{ cpuPct: { label: 'CPU', color: 'var(--primary-text)' } }}>
            <AreaChart data={points}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="t" minTickGap={24} />
              <YAxis domain={[0, 100]} width={36} />
              <ChartTooltip content={<ChartTooltipContent />} formatter={(v) => `${Number(v)}%`} />
              <Area type="monotone" dataKey="cpuPct" name="CPU" stroke="var(--primary-text)" fill="var(--primary)" fillOpacity={0.12} isAnimationActive={false} />
            </AreaChart>
          </ChartCard>
          <ChartCard title="Memória % (e swap)" config={{ memPct: { label: 'Memória', color: 'var(--color-emerald-600)' }, swapPct: { label: 'Swap', color: 'var(--color-orange-600)' } }}>
            <AreaChart data={points}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="t" minTickGap={24} />
              <YAxis domain={[0, 100]} width={36} />
              <ChartTooltip content={<ChartTooltipContent />} formatter={(v) => `${Number(v)}%`} />
              <ChartLegend content={<ChartLegendContent />} />
              <Area type="monotone" dataKey="memPct" name="Memória" stroke="var(--color-emerald-600)" fill="var(--color-emerald-500)" fillOpacity={0.12} isAnimationActive={false} />
              <Area type="monotone" dataKey="swapPct" name="Swap" stroke="var(--color-orange-600)" fill="var(--color-orange-500)" fillOpacity={0.10} isAnimationActive={false} />
            </AreaChart>
          </ChartCard>
          <ChartCard title="Disco % por montagem" config={Object.fromEntries((mountKeys.length ? mountKeys : ['/']).map((key, i) => [mountKeys.length ? `m:${key}` : 'diskPct', { label: key, color: SERIES[i % SERIES.length] }]))}>
            <LineChart data={points}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="t" minTickGap={24} />
              <YAxis domain={[0, 100]} width={36} />
              <ChartTooltip content={<ChartTooltipContent />} formatter={(v) => `${Number(v)}%`} />
              <ChartLegend content={<ChartLegendContent />} />
              {(mountKeys.length ? mountKeys : ['/']).map((k, i) => (
                <Line key={k} type="monotone" dataKey={mountKeys.length ? `m:${k}` : 'diskPct'} name={k} stroke={SERIES[i % SERIES.length]} dot={false} isAnimationActive={false} />
              ))}
            </LineChart>
          </ChartCard>
          <ChartCard title="Rede (Mbps)" config={{ rx: { label: 'Recebido', color: 'var(--primary-text)' }, tx: { label: 'Enviado', color: 'var(--color-emerald-600)' } }}>
            <LineChart data={points}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="t" minTickGap={24} />
              <YAxis width={44} />
              <ChartTooltip content={<ChartTooltipContent />} formatter={(v) => `${Number(v).toLocaleString('pt-BR')} Mbps`} />
              <ChartLegend content={<ChartLegendContent />} />
              <Line type="monotone" dataKey="rx" name="Recebido" stroke="var(--primary-text)" dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="tx" name="Enviado" stroke="var(--color-emerald-600)" dot={false} isAnimationActive={false} />
            </LineChart>
          </ChartCard>
        </div>
      )}
    </div>
  );
}

function ChartCard({ title, children, config }: { title: string; children: React.JSX.Element; config: ChartConfig }) {
  return (
    <Card title={title} compact>
      <div className="h-[220px]">
        <ChartContainer config={config} className="h-full w-full aspect-auto" style={{ height: '100%' }}>
          {children}
        </ChartContainer>
      </div>
    </Card>
  );
}
