import { finishBulkOperation } from '../bulkOperation';
import { BulkTable as Table } from '@/components/BulkTable';
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Icon, Button, Card, Field, Modal, Segmented, Skeleton, TextInput, useConfirm, useToast, type Column, COLUMN_WIDTH } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { OPS, isAgentDown, useOpsPerms, type ServerRow } from '../api';
import { AgentDownBanner, ErrorCard, StateBadge, useOperationTracker } from '../components';
import { bytesH, dateTime, pctH } from '../fmt';

interface Proc {
  pid: number;
  user: string;
  command: string;
  cpuPct: number;
  memPct: number;
  rssBytes: number;
  state: string;
  startedAt: string;
}
const PROC_STATE: Record<string, string> = { R: 'Executando', S: 'Dormindo', D: 'Aguardando E/S', Z: 'Zumbi', T: 'Parado', I: 'Ocioso' };

export function ProcessesTab({ server }: { server: ServerRow }) {
  const [sort, setSort] = useState<'cpu' | 'mem'>('cpu');
  const [limit, setLimit] = useState<'15' | '30' | '50'>('15');
  const [paused, setPaused] = useState(false);
  const q = useQuery({
    queryKey: ['ops', 'processes', server.id, sort, limit],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Proc[]>(`${OPS}/servers/${server.id}/processes`, { sort, limit }, { signal }),
    refetchInterval: paused ? false : 5000,
    placeholderData: (p) => p,
  });
  if (isAgentDown(q.error)) return <AgentDownBanner since={server.lastSeenAt} />;
  const cols: Column<Proc>[] = [
    { key: 'pid', header: 'PID', width: COLUMN_WIDTH.short, render: (p) => p.pid },
    { key: 'user', header: 'Usuário', render: (p) => p.user },
    { key: 'cmd', header: 'Comando', render: (p) => <code className="break-all">{p.command}</code> },
    { key: 'cpu', header: 'CPU %', width: COLUMN_WIDTH.number, align: 'right', render: (p) => pctH(p.cpuPct) },
    { key: 'mem', header: 'Mem %', width: COLUMN_WIDTH.number, align: 'right', render: (p) => pctH(p.memPct) },
    { key: 'rss', header: 'RSS', width: COLUMN_WIDTH.number, align: 'right', render: (p) => bytesH(p.rssBytes) },
    { key: 'state', header: 'Estado', width: COLUMN_WIDTH.status, render: (p) => PROC_STATE[p.state] ?? p.state },
    { key: 'start', header: 'Início', width: COLUMN_WIDTH.dateTime, render: (p) => dateTime(p.startedAt) },
  ];
  return (
    <Card
      title="Processos"
      meta="Atualização a cada 5 s enquanto a aba está aberta. CPU % é relativo a um núcleo."
      action={
        <div className="row">
          <Segmented<'cpu' | 'mem'> ariaLabel="Ordenar por" value={sort} onChange={setSort} options={[{ value: 'cpu', label: 'CPU' }, { value: 'mem', label: 'Memória' }]} />
          <Segmented<'15' | '30' | '50'> ariaLabel="Quantidade" value={limit} onChange={setLimit} options={['15', '30', '50'].map((v) => ({ value: v as '15', label: v }))} />
          <Button variant="outline" size="sm" icon={paused ? <Icon name="play_arrow" size={14} /> : <Icon name="pause" size={14} />} onClick={() => setPaused((p) => !p)}>
            {paused ? 'Retomar' : 'Pausar'}
          </Button>
        </div>
      }
    >
      {q.isError ? <ErrorCard error={q.error} onRetry={q.refetch} /> : q.isLoading ? <Skeleton height={20} count={10} /> : <Table columns={cols} rows={q.data ?? []} rowKey={(p) => String(p.pid)} />}
    </Card>
  );
}

interface Svc {
  unit: string;
  label: string;
  description: string | null;
  loadState?: string;
  activeState: string;
  subState: string;
  since: string | null;
  mainPid: number | null;
  memoryBytes: number | null;
  restartAllowed: boolean;
  reinforced: boolean;
}

export function ServicesTab({ server }: { server: ServerRow }) {
  const { canWrite } = useOpsPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const ops = useOperationTracker();
  const [reinforced, setReinforced] = useState<Svc | null>(null);
  const [typed, setTyped] = useState('');
  const q = useQuery({ queryKey: ['ops', 'services', server.id], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Svc[]>(`${OPS}/servers/${server.id}/services`, undefined, { signal }), refetchInterval: 15_000 });
  const restart = useMutation({
    mutationFn: (v: { unit: string; confirmName?: string }) => api.post<{ operationId: string }>(`${OPS}/servers/${server.id}/services/${encodeURIComponent(v.unit)}/restart`, { confirmName: v.confirmName }),
    onMutate: () => toast.loading('Solicitando reinício do serviço…'),
    // O reinício roda no agente: o acompanhamento da operação conclui o mesmo aviso.
    onSuccess: (r, _v, id) => {
      setReinforced(null);
      ops.track(r.operationId, id);
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  if (isAgentDown(q.error)) return <AgentDownBanner since={server.lastSeenAt} />;
  const ask = async (sv: Svc) => {
    if (sv.reinforced) {
      setTyped('');
      setReinforced(sv);
      return;
    }
    if (await confirm({ title: `Reiniciar ${sv.label}?`, message: `A unidade ${sv.unit} será reiniciada; o serviço pode ficar indisponível por alguns segundos.`, confirmLabel: 'Reiniciar' })) restart.mutate({ unit: sv.unit });
  };
  const cols: Column<Svc>[] = [
    { key: 'unit', header: 'Unidade', render: (x) => <strong>{x.unit}</strong> },
    { key: 'desc', header: 'Descrição', render: (x) => x.label + (x.description && x.description !== x.label ? ` — ${x.description}` : '') },
    { key: 'state', header: 'Estado', width: COLUMN_WIDTH.status, render: (x) => (x.loadState === 'not-found' ? <StateBadge state="não instalado" /> : <StateBadge state={x.activeState} />) },
    { key: 'sub', header: 'Sub-estado', render: (x) => x.subState },
    { key: 'since', header: 'Ativo desde', width: COLUMN_WIDTH.dateTime, render: (x) => dateTime(x.since) || '—' },
    { key: 'pid', header: 'PID', width: COLUMN_WIDTH.short, render: (x) => x.mainPid ?? '—' },
    { key: 'mem', header: 'Memória', width: COLUMN_WIDTH.number, align: 'right', render: (x) => (x.memoryBytes ? bytesH(x.memoryBytes) : '—') },
  ];
  return (
    <Card title="Serviços (allowlist)">
      {q.isError ? (
        <ErrorCard error={q.error} onRetry={q.refetch} />
      ) : q.isLoading ? (
        <Skeleton height={20} count={5} />
      ) : (
        <Table
          selectionScope={server.id}
          onBulkComplete={() => q.refetch()}
          bulkActions={canWrite && !isAgentDown(q.error) ? [{ label: 'Reiniciar serviços', confirmation: 'Os serviços selecionados poderão ficar indisponíveis durante o reinício.', when: row => row.restartAllowed && !row.reinforced, run: row => finishBulkOperation(api.post(`${OPS}/servers/${server.id}/services/${encodeURIComponent(row.unit)}/restart`)) }] : []}
          columns={cols}
          rows={q.data ?? []}
          rowKey={(x) => x.unit}
          actions={(x) =>
            canWrite && x.restartAllowed ? (
              <Button size="sm" variant="outline" icon={<Icon name="refresh" size={14} />} onClick={() => ask(x)} loading={restart.isPending && restart.variables?.unit === x.unit}>
                Reiniciar
              </Button>
            ) : null
          }
        />
      )}
      <Modal
        open={!!reinforced}
        onClose={() => setReinforced(null)}
        title={`Reiniciar ${reinforced?.label ?? ''}?`}
        footer={
          <>
            <Button variant="outline" onClick={() => setReinforced(null)}>
              Cancelar
            </Button>
            <Button variant="destructive" disabled={typed !== reinforced?.unit} loading={restart.isPending} onClick={() => reinforced && restart.mutate({ unit: reinforced.unit, confirmName: typed })}>
              Reiniciar
            </Button>
          </>
        }
      >
        <p>Reiniciar {reinforced?.unit} interrompe todos os contêineres (inclusive a plataforma) por alguns segundos.</p>
        <Field label={`Digite "${reinforced?.unit}" para confirmar`} required htmlFor="ops-unit-confirm">
          <TextInput id="ops-unit-confirm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </Field>
      </Modal>
      {ops.node}
    </Card>
  );
}
