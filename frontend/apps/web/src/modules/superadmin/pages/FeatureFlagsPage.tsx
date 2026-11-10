import { BulkTable as Table } from '@/components/BulkTable';
import { EmptyState, COLUMN_WIDTH } from '@orvya/ui';
import { TableBody as MatrixBody, TableRow as MatrixRow, TableCell as MatrixCell } from '@orvya/ui/shadcn/table';
import { useConfirm } from '@orvya/ui';
import { crmText } from '@/lib/crm';
import { TableSurface } from '@orvya/ui';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon, Autocomplete, Button, Card, Field, IconButton, Modal, PageHeader, Select, Skeleton, Switch, TextInput, useDraftGuard, useToast, type AcOption, type Column } from '@orvya/ui';
import { AddButton } from '@/components/AddButton';
import { api, errorMessage } from '@/lib/api';
import { ActionModal, ErrorCard, StatusBadge, useSaPerms } from '../ui';
import { loadTenants } from '../components/lookups';

interface Flag {
  key: string;
  description: string | null;
  enabledGlobal: boolean;
  plans: string[];
  overrides: { tenantId: string; tenantName: string; enabled: boolean }[];
}

export default function FeatureFlagsPage() {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [create, setCreate] = useState(false);
  const [edit, setEdit] = useState<Flag | null>(null);
  const [ov, setOv] = useState<Flag | null>(null);
  const [del, setDel] = useState<Flag | null>(null);
  const q = useQuery({ queryKey: ['sa', 'flags'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Flag[]>('/superadmin/feature-flags', undefined, { signal }) });
  const inv = () => qc.invalidateQueries({ queryKey: ['sa', 'flags'] });
  const toggle = useMutation({
    mutationFn: ({ key, enabledGlobal }: { key: string; enabledGlobal: boolean }) => api.patch(`/superadmin/feature-flags/${encodeURIComponent(key)}`, { enabledGlobal }),
    onMutate: (v) => toast.loading(`${v.enabledGlobal ? 'Ligando' : 'Desligando'} ${crmText(v.key)} para todos…`),
    onSuccess: (_r, v, id) => {
      toast.success(`${crmText(v.key)} ${v.enabledGlobal ? 'ligado' : 'desligado'} para todos.`, { id });
      inv();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const remove = useMutation({
    mutationFn: (key: string) => api.del(`/superadmin/feature-flags/${encodeURIComponent(key)}`),
    onMutate: () => toast.loading('Excluindo recurso…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Recurso excluído.', { id });
      setDel(null);
      inv();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const cols: Column<Flag>[] = [
    { key: 'key', header: 'Código', width: COLUMN_WIDTH.code, render: (f) => <code>{crmText(f.key)}</code> },
    { key: 'desc', header: 'Descrição', render: (f) => crmText(f.description ?? '—') },
    {
      key: 'global',
      header: 'Padrão', width: COLUMN_WIDTH.short,
      render: (f) => <div className="flex flex-wrap items-center gap-2"><Switch checked={f.enabledGlobal} disabled={!perms.canWrite || toggle.isPending} onChange={async (value) => { if (await confirm({ title: `${value ? 'Ligar' : 'Desligar'} ${crmText(f.key)} para todos?`, message: 'O padrão vale para os escritórios sem definição específica no plano ou exceção própria.', confirmLabel: value ? 'Ligar recurso' : 'Desligar recurso' })) toggle.mutate({ key: f.key, enabledGlobal: value }); }} label={<span className="sr-only">Padrão de {crmText(f.key)}</span>} /><StatusBadge status={f.enabledGlobal ? 'ACTIVE' : 'DISABLED'} kind="generic" label={f.enabledGlobal ? 'Ativado' : 'Desativado'} /></div>,
    },
    {
      key: 'plans',
      header: 'Planos que habilitam', width: COLUMN_WIDTH.short,
      render: (f) =>
        f.plans.length ? (
          <span className="row gap-2">
            {f.plans.map((p) => (
              <StatusBadge key={p} status="TRIAL" label={p} />
            ))}
          </span>
        ) : (
          '—'
        ),
    },
    { key: 'ov', header: 'Exceções', width: COLUMN_WIDTH.number, align: 'right', render: (f) => f.overrides.length },
  ];
  return (
    <>
      <PageHeader
        title="Recursos em teste"
        subtitle="Libere funcionalidades aos poucos. Vale primeiro a exceção do escritório, depois o plano e, por fim, o padrão."
        actions={perms.canWrite && <AddButton label="Adicionar recurso" onClick={() => setCreate(true)} />}
      />
      {q.isError ? (
        <ErrorCard error={q.error} onRetry={q.refetch} />
      ) : !q.data ? (
        <Card>
          <Skeleton count={6} height={20} />
        </Card>
      ) : (
        <Table
          caption="Recursos em teste"
          onBulkComplete={inv}
          bulkActions={perms.canWrite ? [
            { label: 'Ligar para todos', when: row => !row.enabledGlobal, confirmation: 'Os recursos selecionados serão ligados para todos. Definições específicas por plano e escritório serão preservadas.', run: row => api.patch(`/superadmin/feature-flags/${encodeURIComponent(row.key)}`, { enabledGlobal: true }) },
            { label: 'Desligar para todos', when: row => row.enabledGlobal, danger: true, confirmation: 'Os recursos selecionados serão desligados para todos e ficarão indisponíveis para os escritórios afetados.', run: row => api.patch(`/superadmin/feature-flags/${encodeURIComponent(row.key)}`, { enabledGlobal: false }) },
            { label: 'Excluir recursos', danger: true, run: row => api.del(`/superadmin/feature-flags/${encodeURIComponent(row.key)}`) },
          ] : []}
          columns={cols}
          rows={q.data}
          rowKey={(f) => f.key}
          actions={(f) => (
            <>
              <IconButton label="Exceções por escritório" onClick={() => setOv(f)}>
                <Icon name="group" size={16} />
              </IconButton>
              {perms.canWrite && (
                <>
                  <IconButton label="Editar" onClick={() => setEdit(f)}>
                    <Icon name="edit" size={16} />
                  </IconButton>
                  <IconButton label="Excluir" onClick={() => setDel(f)}>
                    <Icon name="delete" size={16} />
                  </IconButton>
                </>
              )}
            </>
          )}
        />
      )}
      {create && <FlagFormModal onClose={() => setCreate(false)} />}
      {edit && <FlagFormModal flag={edit} onClose={() => setEdit(null)} />}
      {ov && <OverridesModal flag={q.data?.find((x) => x.key === ov.key) ?? ov} onClose={() => setOv(null)} />}
      <ActionModal open={!!del} onClose={() => setDel(null)} title={`Excluir o recurso ${crmText(del?.key ?? '')}?`} risk="danger" confirmLabel="Excluir" loading={remove.isPending} onConfirm={() => del && remove.mutate(del.key)}>
        <p className="m-0">O recurso também será removido dos planos e das exceções dos escritórios.</p>
      </ActionModal>
    </>
  );
}

function FlagFormModal({ flag, onClose }: { flag?: Flag; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [key, setKey] = useState(flag?.key ?? '');
  const [description, setDescription] = useState(crmText(flag?.description ?? ''));
  const [enabledGlobal, setEnabled] = useState(flag?.enabledGlobal ?? false);
  const valid = /^[a-zA-Z0-9]+(\.[a-zA-Z0-9_]+)*$/.test(key);
  const m = useMutation({
    mutationFn: () =>
      flag
        ? api.patch(`/superadmin/feature-flags/${encodeURIComponent(flag.key)}`, { description: description || null, enabledGlobal })
        : api.post('/superadmin/feature-flags', { key, description: description || null, enabledGlobal }),
    onMutate: () => toast.loading('Salvando recurso…'),
    onSuccess: (_r, _v, id) => {
      toast.success(flag ? 'Recurso atualizado.' : 'Recurso criado.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'flags'] });
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <ActionModal open onClose={onClose} title={flag ? `Editar ${crmText(flag.key)}` : 'Adicionar recurso em teste'} risk="info" confirmLabel="Salvar" loading={m.isPending} onConfirm={() => m.mutate()} disabled={!flag && !valid}>
      <Field label="Código" required htmlFor="ff-key" hint={flag ? 'O código não pode ser alterado.' : 'Ex.: modulo.recurso (letras, números, pontos e _).'} error={!flag && key && !valid ? 'Código inválido.' : null}>
        <TextInput id="ff-key" value={flag ? crmText(key) : key} onChange={(e) => setKey(e.target.value)} disabled={!!flag} invalid={!flag && !!key && !valid} />
      </Field>
      <Field label="Descrição" htmlFor="ff-desc">
        <TextInput id="ff-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} />
      </Field>
      <Switch checked={enabledGlobal} onChange={setEnabled} label="Ligado para todos" />
    </ActionModal>
  );
}

function OverridesModal({ flag, onClose }: { flag: Flag; onClose: () => void }) {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const [tenant, setTenant] = useState<AcOption | null>(null);
  const [value, setValue] = useState<'on' | 'off' | 'inherit'>('on');
  const m = useMutation({
    mutationFn: ({ tenantId, enabled }: { tenantId: string; enabled: boolean | null }) => api.put(`/superadmin/feature-flags/${encodeURIComponent(flag.key)}/tenants/${tenantId}`, { enabled }),
    onMutate: (v) => toast.loading(v.enabled === null ? 'Removendo exceção…' : 'Aplicando exceção…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Exceção atualizada.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'flags'] });
      setTenant(null);
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  // Como no ActionModal: escritório escolhido e ainda não aplicado pede confirmação antes de fechar.
  const guard = useDraftGuard(!!tenant, m.isPending);
  const requestClose = () => guard.close(onClose);
  return (
    <Modal
      open
      onClose={requestClose}
      title={`Exceções por escritório — ${crmText(flag.key)}`}
      width={640}
      footer={
        <>
          <Button variant="outline" onClick={requestClose}>
            Fechar
          </Button>
          {perms.canWrite && (
            <Button disabled={!tenant} loading={m.isPending} onClick={() => tenant && m.mutate({ tenantId: tenant.id, enabled: value === 'inherit' ? null : value === 'on' })}>
              Aplicar
            </Button>
          )}
        </>
      }
    >
      <div className="stack-sm">
        {perms.canWrite && (
          <div className="grid items-end gap-4 sm:grid-cols-[minmax(0,1fr)_140px]">
            <Field label="Escritório">
              <Autocomplete aria-label="Escritório" placeholder="Buscar escritório" minChars={2} value={tenant} onChange={setTenant} load={loadTenants} />
            </Field>
            <Select aria-label="Valor" value={value} onChange={(e) => setValue(e.target.value as 'on')} options={[{ value: 'on', label: 'Ligado' }, { value: 'off', label: 'Desligado' }, { value: 'inherit', label: 'Seguir padrão' }]} />
          </div>
        )}
        {flag.overrides.length === 0 ? (
          <EmptyState compact illustration="team" title="Nenhuma exceção. Todos os escritórios seguem o plano ou o padrão." />
        ) : (
          <TableSurface compact caption="Escritórios com configuração específica" >
            <MatrixBody>
              {flag.overrides.map((o) => (
                <MatrixRow key={o.tenantId}>
                  <MatrixCell>{o.tenantName}</MatrixCell>
                  <MatrixCell>{o.enabled ? <StatusBadge status="ACTIVE" kind="generic" label="Ligado" /> : <StatusBadge status="CANCELED" label="Desligado" />}</MatrixCell>
                  <MatrixCell className="text-right">
                    {perms.canWrite && (
                      <Button variant="link" size="sm" onClick={() => m.mutate({ tenantId: o.tenantId, enabled: null })}>
                        Remover
                      </Button>
                    )}
                  </MatrixCell>
                </MatrixRow>
              ))}
            </MatrixBody>
          </TableSurface>
        )}
      </div>
    </Modal>
  );
}
