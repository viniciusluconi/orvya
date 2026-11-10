import { ExpandableSearch } from '@orvya/ui';
import { useEffect, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Icon, Button, Card, Field, Select, Skeleton, Switch, TextInput, useToast } from '@orvya/ui';
import { api } from '@/lib/api';
import { OPS, isAgentDown, type ServerRow } from '../api';
import { AgentDownBanner, ErrorCard, LogLines, toolbarClass } from '../components';
import { bytesH } from '../fmt';

interface Sources {
  journald: string[];
  files: { id: string; path: string; sizeBytes: number | null }[];
}
interface LogLine {
  ts: string | null;
  priority?: number;
  message: string;
}
interface LogPage {
  lines: LogLine[];
  nextCursor: string | null;
  scannedLines: number;
  truncated: boolean;
}

const PRIORITIES = [
  { value: '', label: 'Todas' },
  { value: '0-3', label: 'Erros (0–3)' },
  { value: '0-4', label: 'Avisos ou pior (0–4)' },
  { value: '0-6', label: 'Informativo ou pior (0–6)' },
];

const toIso = (local: string) => (local ? new Date(local).toISOString() : undefined);

export function LogsTab({ server }: { server: ServerRow }) {
  const toast = useToast();
  const sources = useQuery({ queryKey: ['ops', 'logSources', server.id], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Sources>(`${OPS}/servers/${server.id}/logs/sources`, undefined, { signal }) });
  const [source, setSource] = useState('');
  const [q, setQ] = useState('');
  const [applied, setApplied] = useState({ q: '', priority: '', since: '', until: '' });
  const [priority, setPriority] = useState('');
  const [since, setSince] = useState('');
  const [until, setUntil] = useState('');
  const [live, setLive] = useState(false);
  const [connection, setConnection] = useState('Pausado');
  const [lastMessage, setLastMessage] = useState<string | null>(null);
  const [liveLines, setLiveLines] = useState<LogLine[]>([]);
  const es = useRef<EventSource | null>(null);

  useEffect(() => {
    if (!source && sources.data) setSource(sources.data.journald[0] ? `journald:${sources.data.journald[0]}` : sources.data.files[0] ? `file:${sources.data.files[0].id}` : '');
  }, [sources.data, source]);

  const logs = useInfiniteQuery({
    queryKey: ['ops', 'logs', server.id, source, applied],
    enabled: !!source,
    initialPageParam: '' as string,
    queryFn: ({ pageParam , signal }) =>
      api.get<LogPage>(`${OPS}/servers/${server.id}/logs`, {
        source,
        q: applied.q || undefined,
        priority: source.startsWith('journald:') ? applied.priority || undefined : undefined,
        since: toIso(applied.since),
        until: toIso(applied.until),
        cursor: pageParam || undefined,
        limit: 200,
      }, { signal }),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });

  // "Ao vivo" (SSE): linhas novas acrescentadas no topo
  useEffect(() => {
    es.current?.close();
    es.current = null;
    if (!live || !source) return;
    const url = `/api/v1${OPS}/servers/${encodeURIComponent(server.id)}/logs/stream?source=${encodeURIComponent(source)}${applied.q ? `&q=${encodeURIComponent(applied.q)}` : ''}`;
    const ev = new EventSource(url, { withCredentials: true });
    setConnection('Conectando');
    ev.onopen = () => setConnection('Ao vivo');
    ev.addEventListener('line', (m) => {
      setLastMessage(new Date().toLocaleTimeString('pt-BR'));
      try {
        const l = JSON.parse((m as MessageEvent).data) as LogLine;
        setLiveLines((prev) => [l, ...prev].slice(0, 2000));
      } catch {
        /* ignora */
      }
    });
    ev.onerror = () => {
      setConnection(ev.readyState === EventSource.CLOSED ? 'Desconectado' : 'Reconectando');
    };
    es.current = ev;
    return () => ev.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, source, applied.q, server.id]);

  if (isAgentDown(sources.error)) return <AgentDownBanner since={server.lastSeenAt} />;
  if (sources.isError) return <ErrorCard error={sources.error} onRetry={sources.refetch} />;

  const options = [
    ...(sources.data?.journald ?? []).map((u) => ({ value: `journald:${u}`, label: `journald · ${u}` })),
    ...(sources.data?.files ?? []).map((f) => ({ value: `file:${f.id}`, label: `arquivo · ${f.path}${f.sizeBytes !== null ? ` (${bytesH(f.sizeBytes)})` : ' (inexistente)'}`, disabled: f.sizeBytes === null })),
  ];
  const lines = [...liveLines, ...(logs.data?.pages.flatMap((p) => p.lines) ?? [])];
  const last = logs.data?.pages[logs.data.pages.length - 1];

  return (
    <Card>
      <form
        className={toolbarClass}
        onSubmit={(e) => {
          e.preventDefault();
          setApplied({ q, priority, since, until });
        }}
      >
        <Field label="Fonte" htmlFor="log-src">
          <Select id="log-src" value={source} onChange={(e) => setSource(e.target.value)} options={options} style={{ minWidth: 260 }} />
        </Field>
        {source.startsWith('journald:') && (
          <Field label="Prioridade" htmlFor="log-pr">
            <Select id="log-pr" value={priority} onChange={(e) => setPriority(e.target.value)} options={PRIORITIES} />
          </Field>
        )}
        <Field label="Desde" htmlFor="log-since">
          <TextInput id="log-since" type="datetime-local" value={since} onChange={(e) => setSince(e.target.value)} />
        </Field>
        <Field label="Até" htmlFor="log-until">
          <TextInput id="log-until" type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} />
        </Field>
        <Button type="submit" icon={<Icon name="search" size={20} className="size-5!" />}>
          Buscar
        </Button>
        <Switch checked={live} onChange={(value) => { setLive(value); if (!value) setConnection('Pausado'); }} label="Ao vivo" />
        <span role="status">{connection}{lastMessage ? ` · Última mensagem ${lastMessage}` : ''}</span>
        <Button
          variant="outline"
          icon={<Icon name="download" size={14} />}
          onClick={() =>
            toast
              .promise(api.download(`${OPS}/servers/${server.id}/logs/download`, { source, since: toIso(applied.since), until: toIso(applied.until) }, 'log.txt'), { loading: 'Preparando o download do log…', success: 'Log baixado.' })
              .catch(() => undefined)
          }
        >
          Baixar
        </Button>
        <ExpandableSearch inputLabel="Pesquisar nos logs" id="log-q" value={q} maxLength={200} onChange={(value) => setQ(value)} />
      </form>
      {logs.isError ? (
        <ErrorCard error={logs.error} onRetry={logs.refetch} />
      ) : logs.isLoading ? (
        <Skeleton height={16} count={12} />
      ) : (
        <>
          {live && <p className="muted small">Modo ao vivo: novas linhas aparecem no topo.</p>}
          <LogLines lines={lines} />
          <div className="row mt-[var(--space-4)]">
            {logs.hasNextPage && (
              <Button variant="outline" size="sm" loading={logs.isFetchingNextPage} onClick={() => logs.fetchNextPage()}>
                Carregar mais antigos
              </Button>
            )}
            {last && (
              <span className="muted small">
                {last.scannedLines.toLocaleString('pt-BR')} linhas varridas{last.truncated ? ' (limite de 50.000 por busca atingido)' : ''}.
              </span>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
