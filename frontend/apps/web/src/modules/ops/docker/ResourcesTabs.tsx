import { AddButton } from '@/components/AddButton';
import { ExpandableSearch } from '@orvya/ui';
import { BulkTable as Table } from '@/components/BulkTable';
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon, Badge, Banner, Button, Card, Checkbox, EmptyState, Field, IconButton, Modal, RadioGroup, Skeleton, TextInput, useConfirm, useToast, type Column, COLUMN_WIDTH } from '@orvya/ui';
import { ApiError, api, errorMessage } from '@/lib/api';
import { dockerBase, isAgentDown, useOpsPerms } from '../api';
import { ErrorCard, LockIcon, ViolationList, toolbarClass, useOperationTracker, violationsOf } from '../components';
import { bytesH, dateTime } from '../fmt';

interface Image {
  id: string;
  shortId: string;
  tags: string[];
  size: number;
  created: string;
  usedBy: string[];
  dangling: boolean;
}
interface Volume {
  name: string;
  driver: string;
  project: string | null;
  created: string | null;
  size: number | null;
  usedBy: string[];
  protected: boolean;
}
interface Network {
  id: string;
  name: string;
  driver: string;
  scope: string;
  subnet: string | null;
  internal: boolean;
  containers: string[];
  protected: boolean;
}

const retry = (n: number, e: unknown) => !isAgentDown(e) && n < 2;
const inUseMsg = (e: unknown) => {
  if (e instanceof ApiError && ['IMAGE_IN_USE', 'VOLUME_IN_USE', 'NETWORK_IN_USE'].includes(e.code)) {
    const by = (e.details as any)?.usedBy as string[] | undefined;
    return `${e.message}${by?.length ? ` (${by.join(', ')})` : ''}`;
  }
  return errorMessage(e);
};

function Search({ value, onChange, children }: { value: string; onChange: (v: string) => void; children?: React.ReactNode }) {
  return (
    <div className={toolbarClass}>
      <ExpandableSearch inputLabel="Pesquisar recursos" id="res-q" value={value} onChange={(value) => onChange(value)} />
      {children}
    </div>
  );
}

export function ImagesTab({ serverId, offline }: { serverId: string; offline: boolean }) {
  const { canWrite } = useOpsPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const ops = useOperationTracker();
  const [q, setQ] = useState('');
  const [unused, setUnused] = useState(false);
  const [pull, setPull] = useState(false);
  const [prune, setPrune] = useState(false);
  const [image, setImage] = useState('');
  const [tag, setTag] = useState('latest');
  const [mode, setMode] = useState<'dangling' | 'unused'>('dangling');
  const [pullViol, setPullViol] = useState<{ path: string; rule: string; message: string }[]>([]);
  const list = useQuery({ queryKey: ['ops', 'docker', serverId, 'images'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Image[]>(`${dockerBase(serverId)}/images`, undefined, { signal }), retry });
  const refresh = () => qc.invalidateQueries({ queryKey: ['ops', 'docker', serverId] });
  // Pull e limpeza rodam em segundo plano: o acompanhamento da operação conclui o mesmo aviso.
  const doPull = useMutation({
    mutationFn: () => api.post<{ operationId: string }>(`${dockerBase(serverId)}/images/pull`, { image: image.trim(), tag: tag.trim() || undefined }),
    onMutate: () => toast.loading('Enviando pull da imagem…'),
    onSuccess: (r, _v, id) => {
      setPull(false);
      ops.track(r.operationId, id);
    },
    onError: (e, _v, id) => {
      const v = violationsOf(e);
      if (v) {
        setPullViol(v);
        toast.error('Imagem não permitida. Revise os avisos.', { id });
      } else toast.error(errorMessage(e), { id });
    },
  });
  const doPrune = useMutation({
    mutationFn: () => api.post<{ operationId: string }>(`${dockerBase(serverId)}/images/prune`, { mode }),
    onMutate: () => toast.loading('Enviando limpeza de imagens…'),
    onSuccess: (r, _v, id) => {
      setPrune(false);
      ops.track(r.operationId, id);
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const del = useMutation({
    mutationFn: (i: Image) => api.del(`${dockerBase(serverId)}/images/${encodeURIComponent(i.id)}`),
    onMutate: () => toast.loading('Removendo imagem…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Imagem removida.', { id });
      refresh();
    },
    onError: (e, _v, id) => toast.error(inUseMsg(e), { id }),
  });
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (list.data ?? []).filter((i) => (!unused || !i.usedBy.length) && (!t || i.tags.join(' ').toLowerCase().includes(t) || i.shortId.includes(t)));
  }, [list.data, q, unused]);
  const cols: Column<Image>[] = [
    { key: 'tag', header: 'Repositório:tag', width: COLUMN_WIDTH.primary, render: (i) => (i.dangling ? <span className="muted">&lt;sem tag&gt;</span> : <span style={{ wordBreak: 'break-all' }}>{i.tags.join(', ')}</span>) },
    { key: 'id', header: 'ID', width: COLUMN_WIDTH.short, render: (i) => <code>{i.shortId}</code> },
    { key: 'size', header: 'Tamanho', width: COLUMN_WIDTH.number, align: 'right', render: (i) => bytesH(i.size) },
    { key: 'created', header: 'Criada', width: COLUMN_WIDTH.date, render: (i) => dateTime(i.created) },
    { key: 'used', header: 'Em uso por', render: (i) => (i.usedBy.length ? <span className="small">{i.usedBy.join(', ')}</span> : <Badge tone="neutral">Não usada</Badge>) },
  ];
  if (list.isError && !isAgentDown(list.error)) return <ErrorCard error={list.error} onRetry={list.refetch} />;
  return (
    <Card
      title="Imagens"
      action={
        canWrite && (
          <div className="row">
            <Button variant="outline" icon={<Icon name="ink_eraser" size={14} />} disabled={offline} onClick={() => setPrune(true)}>
              Limpar
            </Button>
            <Button icon={<Icon name="download" size={14} />} disabled={offline} onClick={() => (setPullViol([]), setPull(true))}>
              Pull
            </Button>
          </div>
        )
      }
    >
      <Search value={q} onChange={setQ}>
        <Checkbox checked={unused} onCheckedChange={(checked) => setUnused((checked === true))} label="Somente não usadas" />
      </Search>
      {list.isLoading ? (
        <Skeleton height={20} count={6} />
      ) : !rows.length ? (
        <EmptyState compact illustration={null} title={list.data?.length ? 'Nenhum resultado para os filtros aplicados.' : 'Nenhuma imagem.'} />
      ) : (
        <Table
          selectionScope={{ serverId, q, unused }}
          onBulkComplete={refresh}
          bulkActions={canWrite && !offline ? [{ label: 'Remover imagens', danger: true, when: row => !row.usedBy.length, run: row => api.del(`${dockerBase(serverId)}/images/${encodeURIComponent(row.id)}`) }] : []}
          columns={cols}
          rows={rows}
          rowKey={(i) => i.id}
          actions={(i) =>
            canWrite && !i.usedBy.length ? (
              <IconButton
                label="Remover imagem"
                icon={<Icon name="delete" size={15} />}
                disabled={offline}
                onClick={async () => {
                  if (await confirm({ title: 'Remover imagem?', message: `${i.tags[0] ?? i.shortId} será removida do servidor.`, danger: true, confirmLabel: 'Remover' })) del.mutate(i);
                }}
              />
            ) : null
          }
        />
      )}
      <Modal
        open={pull}
        onClose={() => setPull(false)}
        title="Baixar imagem (pull)"
        footer={
          <>
            <Button variant="outline" onClick={() => setPull(false)}>
              Cancelar
            </Button>
            <Button loading={doPull.isPending} disabled={!image.trim()} onClick={() => doPull.mutate()}>
              Baixar
            </Button>
          </>
        }
      >
        <div className="stack-sm">
          <ViolationList violations={pullViol} title="Imagem não permitida:" />
          <Field label="Imagem" required hint="Ex.: nginx ou ghcr.io/empresa/app" htmlFor="pull-img">
            <TextInput id="pull-img" value={image} onChange={(e) => setImage(e.target.value)} />
          </Field>
          <Field label="Tag" required htmlFor="pull-tag">
            <TextInput id="pull-tag" value={tag} onChange={(e) => setTag(e.target.value)} />
          </Field>
          {tag.trim() === 'latest' && <Banner tone="warning">A tag "latest" muda com o tempo; prefira uma versão fixa.</Banner>}
        </div>
      </Modal>
      <Modal
        open={prune}
        onClose={() => setPrune(false)}
        title="Limpar imagens?"
        footer={
          <>
            <Button variant="outline" onClick={() => setPrune(false)}>
              Cancelar
            </Button>
            <Button variant="destructive" loading={doPrune.isPending} onClick={() => doPrune.mutate()}>
              Limpar
            </Button>
          </>
        }
      >
        <RadioGroup<'dangling' | 'unused'>
          vertical
          value={mode}
          onChange={setMode}
          options={[
            { value: 'dangling', label: 'Somente imagens órfãs (sem tag)' },
            { value: 'unused', label: 'Todas as imagens sem contêiner' },
          ]}
        />
      </Modal>
      {ops.node}
    </Card>
  );
}

export function VolumesTab({ serverId, offline }: { serverId: string; offline: boolean }) {
  const { canWrite } = useOpsPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [unused, setUnused] = useState(false);
  const [create, setCreate] = useState(false);
  const [name, setName] = useState('');
  const list = useQuery({ queryKey: ['ops', 'docker', serverId, 'volumes'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Volume[]>(`${dockerBase(serverId)}/volumes`, undefined, { signal }), retry });
  const refresh = () => qc.invalidateQueries({ queryKey: ['ops', 'docker', serverId] });
  const add = useMutation({
    mutationFn: () => api.post(`${dockerBase(serverId)}/volumes`, { name: name.trim() }),
    onMutate: () => toast.loading('Criando volume…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Volume criado.', { id });
      setCreate(false);
      setName('');
      refresh();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const del = useMutation({
    mutationFn: (v: Volume) => api.del(`${dockerBase(serverId)}/volumes/${encodeURIComponent(v.name)}`),
    onMutate: () => toast.loading('Removendo volume…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Volume removido.', { id });
      refresh();
    },
    onError: (e, _v, id) => toast.error(inUseMsg(e), { id }),
  });
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (list.data ?? []).filter((v) => (!unused || !v.usedBy.length) && (!t || v.name.toLowerCase().includes(t)));
  }, [list.data, q, unused]);
  const cols: Column<Volume>[] = [
    { key: 'name', header: 'Nome', render: (v) => <span className="row flex-nowrap gap-[var(--space-compact)]">{v.protected && <LockIcon />}<span style={{ wordBreak: 'break-all' }}>{v.name}</span></span> },
    { key: 'driver', header: 'Driver', width: COLUMN_WIDTH.short, render: (v) => v.driver },
    { key: 'stack', header: 'Stack', render: (v) => v.project ?? '—' },
    { key: 'used', header: 'Usado por', render: (v) => (v.usedBy.length ? <span className="small">{v.usedBy.join(', ')}</span> : <Badge tone="neutral">Não usado</Badge>) },
    { key: 'size', header: 'Tamanho', width: COLUMN_WIDTH.number, align: 'right', render: (v) => (v.size === null ? '—' : bytesH(v.size)) },
    { key: 'created', header: 'Criado', width: COLUMN_WIDTH.date, render: (v) => dateTime(v.created) || '—' },
  ];
  if (list.isError && !isAgentDown(list.error)) return <ErrorCard error={list.error} onRetry={list.refetch} />;
  return (
    <Card
      title="Volumes"
      action={
        canWrite && (
          <AddButton label="Adicionar volume" disabled={offline} onClick={() => setCreate(true)} />
        )
      }
    >
      <Search value={q} onChange={setQ}>
        <Checkbox checked={unused} onCheckedChange={(checked) => setUnused((checked === true))} label="Não usados" />
      </Search>
      {list.isLoading ? (
        <Skeleton height={20} count={5} />
      ) : !rows.length ? (
        <EmptyState compact illustration={null} title={list.data?.length ? 'Nenhum resultado para os filtros aplicados.' : 'Nenhum volume.'} />
      ) : (
        <Table
          selectionScope={{ serverId, q, unused }}
          onBulkComplete={refresh}
          bulkActions={canWrite && !offline ? [{ label: 'Remover volumes', danger: true, when: row => !row.protected && !row.usedBy.length, confirmation: 'Os dados dos volumes selecionados serão removidos permanentemente.', run: row => api.del(`${dockerBase(serverId)}/volumes/${encodeURIComponent(row.name)}`) }] : []}
          columns={cols}
          rows={rows}
          rowKey={(v) => v.name}
          actions={(v) =>
            canWrite && !v.protected ? (
              <IconButton
                label="Remover volume"
                icon={<Icon name="delete" size={15} />}
                disabled={offline}
                onClick={async () => {
                  if (await confirm({ title: 'Remover volume?', message: `Os dados de ${v.name} serão apagados permanentemente.`, danger: true, typeToConfirm: v.name, confirmLabel: 'Remover' })) del.mutate(v);
                }}
              />
            ) : null
          }
        />
      )}
      <Modal
        open={create}
        onClose={() => setCreate(false)}
        title="Novo volume"
        footer={
          <>
            <Button variant="outline" onClick={() => setCreate(false)}>
              Cancelar
            </Button>
            <Button loading={add.isPending} disabled={!name.trim()} onClick={() => add.mutate()}>
              Criar
            </Button>
          </>
        }
      >
        <Field label="Nome" required hint="Letras, números, _ . - (2–63 caracteres)" htmlFor="vol-name">
          <TextInput id="vol-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      </Modal>
    </Card>
  );
}

export function NetworksTab({ serverId, offline }: { serverId: string; offline: boolean }) {
  const { canWrite } = useOpsPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [create, setCreate] = useState(false);
  const [form, setForm] = useState({ name: '', internal: false, attachable: false, subnet: '' });
  const list = useQuery({ queryKey: ['ops', 'docker', serverId, 'networks'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Network[]>(`${dockerBase(serverId)}/networks`, undefined, { signal }), retry });
  const refresh = () => qc.invalidateQueries({ queryKey: ['ops', 'docker', serverId] });
  const add = useMutation({
    mutationFn: () => api.post(`${dockerBase(serverId)}/networks`, { ...form, name: form.name.trim(), subnet: form.subnet.trim() || undefined }),
    onMutate: () => toast.loading('Criando rede…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Rede criada.', { id });
      setCreate(false);
      setForm({ name: '', internal: false, attachable: false, subnet: '' });
      refresh();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const del = useMutation({
    mutationFn: (n: Network) => api.del(`${dockerBase(serverId)}/networks/${encodeURIComponent(n.id)}`),
    onMutate: () => toast.loading('Removendo rede…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Rede removida.', { id });
      refresh();
    },
    onError: (e, _v, id) => toast.error(inUseMsg(e), { id }),
  });
  const rows = (list.data ?? []).filter((n) => !q.trim() || n.name.toLowerCase().includes(q.trim().toLowerCase()));
  const cols: Column<Network>[] = [
    { key: 'name', header: 'Nome', width: COLUMN_WIDTH.primary, render: (n) => <span className="row flex-nowrap gap-[var(--space-compact)]">{n.protected && <LockIcon />}{n.name}</span> },
    { key: 'driver', header: 'Driver', width: COLUMN_WIDTH.short, render: (n) => n.driver },
    { key: 'scope', header: 'Escopo', width: COLUMN_WIDTH.short, render: (n) => n.scope },
    { key: 'subnet', header: 'Subnet', render: (n) => n.subnet ?? '—' },
    { key: 'internal', header: 'Interna', width: COLUMN_WIDTH.short, render: (n) => (n.internal ? 'Sim' : 'Não') },
    { key: 'containers', header: 'Contêineres', width: COLUMN_WIDTH.number, render: (n) => (n.containers.length ? <span className="small">{n.containers.join(', ')}</span> : '—') },
  ];
  if (list.isError && !isAgentDown(list.error)) return <ErrorCard error={list.error} onRetry={list.refetch} />;
  return (
    <Card
      title="Redes"
      action={
        canWrite && (
          <AddButton label="Adicionar rede" disabled={offline} onClick={() => setCreate(true)} />
        )
      }
    >
      <Search value={q} onChange={setQ} />
      {list.isLoading ? (
        <Skeleton height={20} count={5} />
      ) : !rows.length ? (
        <EmptyState compact illustration={null} title="Nenhum resultado para os filtros aplicados." />
      ) : (
        <Table
          selectionScope={{ serverId, q }}
          onBulkComplete={refresh}
          bulkActions={canWrite && !offline ? [{ label: 'Remover redes', danger: true, when: row => !row.protected && !row.containers.length, run: row => api.del(`${dockerBase(serverId)}/networks/${encodeURIComponent(row.id)}`) }] : []}
          columns={cols}
          rows={rows}
          rowKey={(n) => n.id}
          actions={(n) =>
            canWrite && !n.protected ? (
              <IconButton
                label="Remover rede"
                icon={<Icon name="delete" size={15} />}
                disabled={offline}
                onClick={async () => {
                  if (await confirm({ title: 'Remover rede?', message: `A rede ${n.name} será removida.`, danger: true, confirmLabel: 'Remover' })) del.mutate(n);
                }}
              />
            ) : null
          }
        />
      )}
      <Modal
        open={create}
        onClose={() => setCreate(false)}
        title="Nova rede"
        footer={
          <>
            <Button variant="outline" onClick={() => setCreate(false)}>
              Cancelar
            </Button>
            <Button loading={add.isPending} disabled={!form.name.trim()} onClick={() => add.mutate()}>
              Criar
            </Button>
          </>
        }
      >
        <div className="stack-sm">
          <Field label="Nome" required htmlFor="net-name">
            <TextInput id="net-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="Subnet (opcional)" hint="CIDR, ex.: 172.28.0.0/24" htmlFor="net-subnet">
            <TextInput id="net-subnet" value={form.subnet} onChange={(e) => setForm({ ...form, subnet: e.target.value })} />
          </Field>
          <p className="muted small">Driver: bridge.</p>
          <Checkbox checked={form.internal} onCheckedChange={(checked) => setForm({ ...form, internal: (checked === true) })} label="Interna (sem acesso externo)" />
          <Checkbox checked={form.attachable} onCheckedChange={(checked) => setForm({ ...form, attachable: (checked === true) })} label="Attachable" />
        </div>
      </Modal>
    </Card>
  );
}
