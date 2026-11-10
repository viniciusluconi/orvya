import { AddButton } from '@/components/AddButton';
import { ExpandableSearch } from '@orvya/ui';
import { finishBulkOperation } from '../bulkOperation';
import { BulkTable as Table } from '@/components/BulkTable';
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon, Button, Card, Checkbox, Dropdown, EmptyState, Field, IconButton, Select, Skeleton, useConfirm, useToast, type Column, COLUMN_WIDTH } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { dockerBase, isAgentDown, useOpsPerms, type ContainerRow } from '../api';
import { ErrorCard, LockIcon, ProtectedConfirmModal, StateBadge, toolbarClass, useOperationTracker, type ProtectedConfirm } from '../components';
import { bytesH, dateTime, pctH } from '../fmt';
import { ContainerDrawer } from './ContainerDrawer';
import { ContainerForm } from './ContainerForm';

export function useContainers(serverId: string) {
  return useQuery({ queryKey: ['ops', 'docker', serverId, 'containers'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<ContainerRow[]>(`${dockerBase(serverId)}/containers`, undefined, { signal }), refetchInterval: 10_000, retry: (n, e) => !isAgentDown(e) && n < 2 });
}

const API_ROLES = ['api'];

export function ContainersTab({ serverId, offline }: { serverId: string; offline: boolean }) {
  const { canWrite } = useOpsPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const ops = useOperationTracker();
  const q = useContainers(serverId);
  const [state, setState] = useState('');
  const [stack, setStack] = useState('');
  const [search, setSearch] = useState('');
  const [showStopped, setShowStopped] = useState(true);
  const [protectedReq, setProtectedReq] = useState<ProtectedConfirm | null>(null);
  const [drawer, setDrawer] = useState<{ id: string; tab?: string } | null>(null);
  const [form, setForm] = useState<{ id?: string } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['ops', 'docker', serverId] });
  const action = useMutation({
    mutationFn: (v: { c: ContainerRow; action: 'start' | 'stop' | 'restart' | 'remove' | 'update-image'; body?: Record<string, unknown> }) =>
      v.action === 'remove'
        ? api.del<{ operationId: string }>(`${dockerBase(serverId)}/containers/${encodeURIComponent(v.c.id)}`, v.body ?? {})
        : api.post<{ operationId: string; state?: string }>(`${dockerBase(serverId)}/containers/${encodeURIComponent(v.c.id)}/${v.action}`, v.body ?? {}),
    onMutate: (v) => {
      const msg: Record<string, string> = { start: 'Iniciando contêiner…', stop: 'Parando contêiner…', restart: 'Reiniciando contêiner…', remove: 'Removendo contêiner…', 'update-image': 'Enviando atualização de imagem…' };
      return toast.loading(msg[v.action]);
    },
    onSuccess: (r, v, id) => {
      // A atualização de imagem roda em segundo plano: o acompanhamento conclui o mesmo aviso.
      if (v.action === 'update-image') ops.track(r.operationId, id);
      else {
        const msg: Record<string, string> = { start: 'Container iniciado.', stop: 'Container parado.', restart: 'Container reiniciado.', remove: 'Container removido.' };
        toast.success(msg[v.action], { id });
      }
      refresh();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const run = (c: ContainerRow, a: 'start' | 'stop' | 'restart' | 'remove' | 'update-image', body?: Record<string, unknown>) => action.mutateAsync({ c, action: a, body }).catch(() => undefined);

  const ask = async (c: ContainerRow, a: 'stop' | 'restart' | 'remove' | 'update-image') => {
    const apiWarn = c.role && API_ROLES.includes(c.role) ? ' O painel ficará indisponível por alguns segundos.' : '';
    if (c.protected && (a === 'stop' || a === 'update-image')) {
      setProtectedReq({
        title: a === 'stop' ? `Parar ${c.name}?` : `Atualizar a imagem de ${c.name}?`,
        name: c.name,
        message: `${c.name} é um contêiner protegido da plataforma.${apiWarn}`,
        confirmLabel: a === 'stop' ? 'Parar' : 'Atualizar imagem',
        onConfirm: (b) => action.mutateAsync({ c, action: a, body: b }),
      });
      return;
    }
    const texts = {
      stop: { title: `Parar ${c.name}?`, message: `O contêiner será parado.${apiWarn}`, label: 'Parar' },
      restart: { title: `Reiniciar ${c.name}?`, message: `${c.protected ? 'Container protegido: os serviços da plataforma podem ficar indisponíveis por alguns segundos.' : 'O contêiner será reiniciado.'}${apiWarn}`, label: 'Reiniciar' },
      remove: { title: `Remover ${c.name}?`, message: `O contêiner será removido${c.state === 'running' ? ' (está em execução e será forçado)' : ''}. Volumes não são removidos.`, label: 'Remover' },
      'update-image': { title: `Atualizar a imagem de ${c.name}?`, message: 'A imagem será baixada novamente; se houver versão nova, o contêiner será recriado.', label: 'Atualizar' },
    }[a];
    if (await confirm({ title: texts.title, message: texts.message, confirmLabel: texts.label, danger: a === 'remove' || a === 'stop' })) run(c, a, a === 'remove' ? { force: c.state === 'running' } : {});
  };

  const stacks = useMemo(() => [...new Set((q.data ?? []).map((c) => c.project).filter(Boolean) as string[])].sort(), [q.data]);
  const rows = useMemo(() => {
    const t = search.trim().toLowerCase();
    return (q.data ?? [])
      .filter((c) => showStopped || c.state === 'running')
      .filter((c) => !state || c.state === state)
      .filter((c) => !stack || (stack === '-' ? !c.project : c.project === stack))
      .filter((c) => !t || c.name.toLowerCase().includes(t) || c.image.toLowerCase().includes(t))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [q.data, search, showStopped, state, stack]);

  const cols: Column<ContainerRow>[] = [
    {
      key: 'name',
      header: 'Nome',
      render: (c) => (
        <span className="row flex-nowrap gap-[var(--space-compact)]">
          {c.protected && <LockIcon />}
          <Button variant="link" className="whitespace-nowrap" onClick={() => setDrawer({ id: c.id })}>
            {c.name}
          </Button>
        </span>
      ),
    },
    { key: 'image', header: 'Imagem:tag', render: (c) => <span className="small break-all">{c.image}</span> },
    { key: 'state', header: 'Estado', width: COLUMN_WIDTH.status, render: (c) => <StateBadge state={c.state} /> },
    { key: 'status', header: 'Status', width: COLUMN_WIDTH.status, render: (c) => <span className="small">{c.status}</span> },
    { key: 'stack', header: 'Stack', render: (c) => c.project ?? '—' },
    { key: 'ports', header: 'Portas', render: (c) => {
      const ports = c.ports.filter((port) => port.publicPort);
      return <span className="small">{ports.length ? ports.map((port, i) => <span key={i}>{i > 0 && ', '}{port.ip ?? ''}:{port.publicPort} <Icon name="arrow_forward" size={14} aria-label="para" /> {port.privatePort}/{port.type}</span>) : '—'}</span>;
    } },
    { key: 'cpu', header: 'CPU %', width: COLUMN_WIDTH.number, align: 'right', render: (c) => (c.cpuPct === null ? '—' : pctH(c.cpuPct)) },
    { key: 'mem', header: 'Memória', width: COLUMN_WIDTH.number, align: 'right', render: (c) => (c.memUsage === null ? '—' : `${bytesH(c.memUsage)}${c.memLimit ? ` / ${bytesH(c.memLimit)}` : ''}`) },
    { key: 'created', header: 'Criado', width: COLUMN_WIDTH.date, render: (c) => <span className="small">{dateTime(c.created)}</span> },
  ];

  if (q.isError && !isAgentDown(q.error)) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  const disabled = offline || action.isPending;
  return (
    <Card
      title="Contêineres"
      action={
        canWrite && (
          <AddButton label="Adicionar contêiner" disabled={offline} onClick={() => setForm({})} />
        )
      }
    >
      <div className={toolbarClass}>
        <Field label="Estado" htmlFor="ct-state">
          <Select id="ct-state" value={state} onChange={(e) => setState(e.target.value)} placeholder="Todos" options={['running', 'exited', 'restarting', 'paused', 'created', 'dead'].map((v) => ({ value: v, label: v }))} />
        </Field>
        <Field label="Stack" htmlFor="ct-stack">
          <Select id="ct-stack" value={stack} onChange={(e) => setStack(e.target.value)} placeholder="Todas" options={[{ value: '-', label: '(sem stack)' }, ...stacks.map((v) => ({ value: v, label: v }))]} />
        </Field>
        <Checkbox checked={showStopped} onCheckedChange={(checked) => setShowStopped((checked === true))} label="Mostrar parados" />
        <ExpandableSearch inputLabel="Pesquisar contêineres" id="ct-q" value={search} onChange={(value) => setSearch(value)} />
      </div>
      {q.isLoading ? (
        <Skeleton height={20} count={8} />
      ) : !rows.length ? (
        <EmptyState compact title={q.data?.length ? 'Nenhum resultado para os filtros aplicados.' : 'Nenhum contêiner.'} illustration={null} />
      ) : (
        <Table
          selectionScope={{ serverId, state, stack, search, showStopped }}
          onBulkComplete={refresh}
          bulkActions={canWrite && !offline ? [
            { label: 'Iniciar containers', when: row => !row.protected && row.role !== 'docker-proxy' && row.state !== 'running', run: row => finishBulkOperation(api.post(`${dockerBase(serverId)}/containers/${encodeURIComponent(row.id)}/start`)) },
            { label: 'Parar containers', danger: true, when: row => !row.protected && row.role !== 'docker-proxy' && row.state === 'running', confirmation: 'Os serviços dos contêineres selecionados ficarão indisponíveis.', run: row => finishBulkOperation(api.post(`${dockerBase(serverId)}/containers/${encodeURIComponent(row.id)}/stop`)) },
            { label: 'Reiniciar containers', confirmation: 'Os serviços poderão ficar indisponíveis durante o reinício.', when: row => !row.protected && row.role !== 'docker-proxy', run: row => finishBulkOperation(api.post(`${dockerBase(serverId)}/containers/${encodeURIComponent(row.id)}/restart`)) },
            { label: 'Atualizar imagens', confirmation: 'Os contêineres selecionados serão recriados com a imagem atualizada.', when: row => !row.protected && row.role !== 'docker-proxy', run: row => finishBulkOperation(api.post(`${dockerBase(serverId)}/containers/${encodeURIComponent(row.id)}/update-image`)) },
            { label: 'Remover containers', danger: true, when: row => !row.protected && row.role !== 'docker-proxy', run: row => finishBulkOperation(api.del(`${dockerBase(serverId)}/containers/${encodeURIComponent(row.id)}`)) },
          ] : []}
          columns={cols}
          rows={rows}
          rowKey={(c) => c.id}
          actions={(c) => (
            <div className="row flex-nowrap gap-[var(--space-1)]">
              {canWrite && c.state !== 'running' && <IconButton label="Iniciar" icon={<Icon name="play_arrow" size={15} />} disabled={disabled} onClick={() => run(c, 'start')} />}
              {canWrite && c.state === 'running' && c.role !== 'docker-proxy' && <IconButton label="Parar" icon={<Icon name="stop" size={15} />} disabled={disabled} onClick={() => ask(c, 'stop')} />}
              {canWrite && <IconButton label="Reiniciar" icon={<Icon name="refresh" size={15} />} disabled={disabled} onClick={() => ask(c, 'restart')} />}
              <IconButton label="Logs" icon={<Icon name="description" size={15} />} onClick={() => setDrawer({ id: c.id, tab: 'logs' })} />
              <Dropdown
                align="end"
                trigger={(p) => (
                  <Button {...p} variant="ghost" aria-label={`Mais ações de ${c.name}`} size="icon">
                    <Icon name="more_vert" size={15} />
                  </Button>
                )}
                items={[
                  { label: 'Inspecionar', onClick: () => setDrawer({ id: c.id, tab: 'inspect' }) },
                  { label: 'Editar', hidden: !canWrite || c.protected || c.role === 'docker-proxy', disabled: offline, onClick: () => setForm({ id: c.id }) },
                  { label: 'Atualizar imagem', hidden: !canWrite || c.protected || c.role === 'docker-proxy', disabled: offline, onClick: () => ask(c, 'update-image') },
                  { label: 'Remover', danger: true, hidden: !canWrite || c.protected || c.role === 'docker-proxy', disabled: offline, onClick: () => ask(c, 'remove') },
                ]}
              />
            </div>
          )}
        />
      )}
      <ProtectedConfirmModal req={protectedReq} onClose={() => setProtectedReq(null)} />
      {drawer && <ContainerDrawer serverId={serverId} id={drawer.id} initialTab={drawer.tab} onClose={() => setDrawer(null)} />}
      {form && (
        <ContainerForm
          serverId={serverId}
          containerId={form.id}
          onClose={() => setForm(null)}
          onStarted={(opId, toastId) => {
            setForm(null);
            ops.track(opId, toastId);
            refresh();
          }}
        />
      )}
      {ops.node}
    </Card>
  );
}
