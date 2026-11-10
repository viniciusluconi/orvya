import { ExpandableSearch } from '@orvya/ui';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@orvya/ui/shadcn/chart';
import { TabPanel } from '@orvya/ui';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { Icon, Button, Card, Checkbox, DescriptionList, Modal, Segmented, Skeleton, Switch, Tabs } from '@orvya/ui';
import { api } from '@/lib/api';
import { dockerBase } from '../api';
import { ErrorCard, LockIcon, LogLines, StateBadge, toolbarClass, monoClass } from '../components';
import { cn } from '@orvya/ui/lib/utils';
import { bytesH, chartTime, dateTime, duration } from '../fmt';

type Tab = 'summary' | 'logs' | 'resources' | 'config' | 'inspect';
interface LogLine {
  ts: string | null;
  stream: string;
  message: string;
}

export function ContainerDrawer({ serverId, id, initialTab, onClose }: { serverId: string; id: string; initialTab?: string; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>((['summary', 'logs', 'resources', 'config', 'inspect'].includes(initialTab ?? '') ? initialTab : 'summary') as Tab);
  const inspect = useQuery({ queryKey: ['ops', 'docker', serverId, 'inspect', id], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<any>(`${dockerBase(serverId)}/containers/${encodeURIComponent(id)}`, undefined, { signal }), refetchInterval: 15_000 });
  const c = inspect.data;
  return (
    <Modal open placement="drawer" onClose={onClose} title={c?.name ?? 'Contêiner'} width="var(--size-drawer-w)" headerExtra={<>{c?.protected && <LockIcon />}{c?.State?.Status && <StateBadge state={c.State.Status} />}</>}>
        <div>
          <Tabs<Tab> idPrefix="tabs-containerdrawer-1"
            small
            value={tab}
            onChange={setTab}
            items={[
              { key: 'summary', label: 'Resumo' },
              { key: 'logs', label: 'Logs' },
              { key: 'resources', label: 'Recursos' },
              { key: 'config', label: 'Configuração' },
              { key: 'inspect', label: 'Inspect' },
            ]}
          />
        </div><TabPanel idPrefix="tabs-containerdrawer-1" value={tab}>
        <div className="pt-4">
          {inspect.isError ? (
            <ErrorCard error={inspect.error} onRetry={inspect.refetch} />
          ) : !c ? (
            <Skeleton height={18} count={10} />
          ) : tab === 'summary' ? (
            <Summary c={c} />
          ) : tab === 'logs' ? (
            <Logs serverId={serverId} id={id} name={c.name} />
          ) : tab === 'resources' ? (
            <Resources serverId={serverId} id={id} />
          ) : tab === 'config' ? (
            <Config c={c} />
          ) : (
            <pre className={cn(monoClass, 'max-h-[560px] overflow-auto rounded-md bg-muted p-3 text-sm')}>{JSON.stringify(c, null, 2)}</pre>
          )}
        </div>
    </TabPanel></Modal>
  );
}

function Summary({ c }: { c: any }) {
  const hc = c.HostConfig ?? {};
  const ports = Object.entries<any[]>(hc.PortBindings ?? {}).flatMap(([container, bindings]) => (bindings ?? []).map((binding) => ({ host: `${binding.HostIp || '0.0.0.0'}:${binding.HostPort}`, container })));
  const started = c.State?.StartedAt && c.State.Running ? (Date.now() - Date.parse(c.State.StartedAt)) / 1000 : null;
  return (
    <DescriptionList
      items={[
        ['Imagem', c.Config?.Image],
        ['ID', String(c.Id ?? '').slice(0, 12)],
        ['Estado', `${c.State?.Status ?? '—'}${c.State?.Health?.Status ? ` (saúde: ${c.State.Health.Status})` : ''}`],
        ['Uptime', started !== null ? duration(started) : '—'],
        ['Reinícios', c.RestartCount ?? 0],
        ['Stack', c.project ?? '—'],
        ['Criado', dateTime(c.Created)],
        ['Portas', ports.length ? ports.map((port, i) => <span key={i}>{i > 0 && ', '}{port.host} <Icon name="arrow_forward" size={14} aria-label="para" /> {port.container}</span>) : '—'],
        ['Redes', Object.keys(c.NetworkSettings?.Networks ?? {}).join(', ') || '—'],
        [
          'Montagens',
          (c.Mounts ?? []).length ? (
            <ul className="m-0 pl-[var(--space-5)]">
              {(c.Mounts ?? []).map((m: any, i: number) => (
                <li key={i} className="small">
                  {m.Type}: {m.Name ?? m.Source} <Icon name="arrow_forward" size={14} aria-label="para" /> {m.Destination} {m.RW ? '' : '(somente leitura)'}
                </li>
              ))}
            </ul>
          ) : (
            '—'
          ),
        ],
        ['Limites', `Memória ${hc.Memory ? bytesH(hc.Memory) : 'sem limite'} · CPUs ${hc.NanoCpus ? hc.NanoCpus / 1e9 : 'sem limite'} · PIDs ${hc.PidsLimit || 'sem limite'}`],
        ['Política de reinício', hc.RestartPolicy?.Name || 'no'],
        [
          'Labels',
          Object.keys(c.Config?.Labels ?? {}).length ? (
            <div className="small break-all">
              {Object.entries<string>(c.Config.Labels).map(([k, v]) => (
                <div key={k}>
                  <code>{k}</code>={v}
                </div>
              ))}
            </div>
          ) : (
            '—'
          ),
        ],
      ]}
    />
  );
}

function Config({ c }: { c: any }) {
  const env: string[] = c.Config?.Env ?? [];
  return (
    <div className="stack-sm">
      <p className="muted small">Valores de variáveis com nomes sensíveis (senhas, tokens, chaves) são sempre mascarados.</p>
      <div className={cn(monoClass, 'max-h-[560px] overflow-auto rounded-md bg-muted p-3 text-sm')}>
        {env.length ? env.map((e, i) => <div key={i}>{e}</div>) : 'Sem variáveis de ambiente.'}
      </div>
      <DescriptionList
        items={[
          ['Comando', (c.Config?.Cmd ?? []).join(' ') || '—'],
          ['Entrypoint', (c.Config?.Entrypoint ?? []).join(' ') || '—'],
          ['Usuário', c.Config?.User || '—'],
          ['Diretório de trabalho', c.Config?.WorkingDir || '—'],
        ]}
      />
    </div>
  );
}

function Logs({ serverId, id, name }: { serverId: string; id: string; name: string }) {
  const [tail, setTail] = useState<'200' | '1000' | '5000'>('200');
  const [stdout, setStdout] = useState(true);
  const [stderr, setStderr] = useState(true);
  const [q, setQ] = useState('');
  const [applied, setApplied] = useState('');
  const [live, setLive] = useState(false);
  const [connection, setConnection] = useState('Pausado');
  const [lastMessage, setLastMessage] = useState<string | null>(null);
  const [liveLines, setLiveLines] = useState<LogLine[]>([]);
  const logs = useQuery({
    queryKey: ['ops', 'docker', serverId, 'logs', id, tail, stdout, stderr, applied],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ lines: LogLine[] }>(`${dockerBase(serverId)}/containers/${encodeURIComponent(id)}/logs`, { tail, stdout: String(stdout), stderr: String(stderr), q: applied || undefined }, { signal }),
    enabled: !live,
  });
  const ref = useRef<EventSource | null>(null);
  useEffect(() => {
    ref.current?.close();
    if (!live) return;
    const url = `/api/v1${dockerBase(serverId)}/containers/${encodeURIComponent(id)}/logs/stream?tail=50&stdout=${stdout}&stderr=${stderr}${applied ? `&q=${encodeURIComponent(applied)}` : ''}`;
    const ev = new EventSource(url, { withCredentials: true });
    setConnection('Conectando');
    ev.onopen = () => setConnection('Ao vivo');
    ev.addEventListener('line', (m) => {
      setLastMessage(new Date().toLocaleTimeString('pt-BR'));
      try {
        setLiveLines((prev) => [...prev, JSON.parse((m as MessageEvent).data) as LogLine].slice(-3000));
      } catch {
        /* ignora */
      }
    });
    ev.onerror = () => {
      setConnection(ev.readyState === EventSource.CLOSED ? 'Desconectado' : 'Reconectando');
    };
    ref.current = ev;
    return () => ev.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, serverId, id, stdout, stderr, applied]);
  const lines = live || liveLines.length ? liveLines : (logs.data?.lines ?? []);
  const download = () => {
    const blob = new Blob([lines.map((l) => `${l.ts ?? ''} [${l.stream}] ${l.message}`).join('\n')], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `orvya-${name}-logs.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  return (
    <div className="stack-sm">
      <form
        className={toolbarClass}
        onSubmit={(e) => {
          e.preventDefault();
          setApplied(q);
        }}
      >
        <Segmented<'200' | '1000' | '5000'> ariaLabel="Linhas" value={tail} onChange={setTail} options={['200', '1000', '5000'].map((v) => ({ value: v as '200', label: v }))} />
        <Checkbox checked={stdout} onCheckedChange={(checked) => setStdout((checked === true))} label="stdout" />
        <Checkbox checked={stderr} onCheckedChange={(checked) => setStderr((checked === true))} label="stderr" />
        <Button type="submit" size="sm">
          Buscar
        </Button>
        <Switch checked={live} onChange={(value) => { setLive(value); if (!value) setConnection('Pausado'); }} label="Ao vivo" />
        <span role="status">{connection}{lastMessage ? ` · Última mensagem ${lastMessage}` : ''}</span>
        <Button size="sm" variant="outline" icon={<Icon name="download" size={14} />} onClick={download}>
          Baixar
        </Button>
        <ExpandableSearch inputLabel="Pesquisar nos logs do contêiner" id="cl-q" value={q} onChange={(value) => setQ(value)} maxLength={200} />
      </form>
      {logs.isError ? <ErrorCard error={logs.error} onRetry={logs.refetch} /> : logs.isLoading && !live ? <Skeleton height={14} count={12} /> : <LogLines lines={lines} empty={live ? 'Aguardando novas linhas...' : 'Nenhuma linha.'} />}
    </div>
  );
}

interface Stat {
  at: string;
  cpuPct: number;
  memUsage: number;
  memLimit: number;
  netRx: number;
  netTx: number;
  blkRead: number;
  blkWrite: number;
  running: boolean;
}

function Resources({ serverId, id }: { serverId: string; id: string }) {
  const [hist, setHist] = useState<(Stat & { t: string; mem: number; rxBps: number; txBps: number })[]>([]);
  const q = useQuery({ queryKey: ['ops', 'docker', serverId, 'stats', id], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Stat>(`${dockerBase(serverId)}/containers/${encodeURIComponent(id)}/stats`, undefined, { signal }), refetchInterval: 5000 });
  useEffect(() => {
    const st = q.data;
    if (!st) return;
    setHist((prev) => {
      const last = prev[prev.length - 1];
      const dt = last ? Math.max(1, (Date.now() - Date.parse(last.at)) / 1000) : 5;
      const now = new Date().toISOString();
      const point = { ...st, at: now, t: chartTime(now, false), mem: Math.round((st.memUsage / 1024 / 1024) * 10) / 10, rxBps: last ? Math.max(0, ((st.netRx - last.netRx) * 8) / dt / 1e6) : 0, txBps: last ? Math.max(0, ((st.netTx - last.netTx) * 8) / dt / 1e6) : 0 };
      return [...prev, point].filter((p) => Date.parse(p.at) > Date.now() - 15 * 60_000);
    });
  }, [q.data, q.dataUpdatedAt]);
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (!q.data) return <Skeleton height={160} />;
  if (!q.data.running) return <p className="muted">O contêiner não está em execução.</p>;
  const st = q.data;
  return (
    <div className="stack-sm">
      <DescriptionList
        items={[
          ['CPU', `${st.cpuPct.toLocaleString('pt-BR')}%`],
          ['Memória', `${bytesH(st.memUsage)}${st.memLimit ? ` / ${bytesH(st.memLimit)}` : ''}`],
          ['Rede (total)', <><Icon name="arrow_downward" size={14} aria-label="Recebido" /> {bytesH(st.netRx)} · <Icon name="arrow_upward" size={14} aria-label="Enviado" /> {bytesH(st.netTx)}</>],
          ['Disco (total)', `leitura ${bytesH(st.blkRead)} · escrita ${bytesH(st.blkWrite)}`],
        ]}
      />
      <p className="muted small">Atualização a cada 5 s; últimos 15 minutos mantidos nesta janela.</p>
      {[
        { key: 'cpuPct', title: 'CPU %', color: 'var(--chart-3)', fill: 'var(--chart-1)' },
        { key: 'mem', title: 'Memória (MB)', color: 'var(--chart-4)', fill: 'var(--chart-1)' },
        { key: 'rxBps', title: 'Rede recebida (Mbps)', color: 'var(--chart-3)', fill: 'var(--chart-1)' },
      ].map((cfg) => (
        <Card key={cfg.key} title={cfg.title} compact>
          <div style={{ height: 140 }}>
            <ChartContainer config={{}} className="h-full w-full aspect-auto" style={{ height: '100%' }}>
              <AreaChart data={hist}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="t" minTickGap={30} />
                <YAxis width={40} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Area type="monotone" dataKey={cfg.key} name={cfg.title} stroke={cfg.color} fill={cfg.fill} isAnimationActive={false} />
              </AreaChart>
            </ChartContainer>
          </div>
        </Card>
      ))}
    </div>
  );
}
