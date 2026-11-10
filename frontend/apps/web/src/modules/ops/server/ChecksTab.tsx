import { AddButton } from '@/components/AddButton';
import { BulkTable as Table } from '@/components/BulkTable';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@orvya/ui/shadcn/chart';
import { Tooltip as Hint, COLUMN_WIDTH } from '@orvya/ui';
import { Controller } from 'react-hook-form';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useEffect, useState, useId } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import { Icon, Badge, Button, Card, Checkbox, EmptyState, Field, FormRow, IconButton, Modal, Select, Skeleton, TextInput, useConfirm, useToast, type Column } from '@orvya/ui';
import { opsHttpCheckSchema, type OpsHttpCheckInput } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { applyApiErrors, onInvalid } from '@/lib/forms';
import { OPS, useOpsPerms } from '../api';
import { ErrorCard, toneClass } from '../components';
import { chartTime, dateTime, ms, pctH } from '../fmt';

interface Check {
  id: string;
  name: string;
  url: string;
  method: 'GET' | 'HEAD';
  expectedStatus: number;
  timeoutMs: number;
  intervalSeconds: number;
  keyword: string | null;
  checkTls: boolean;
  isActive: boolean;
  last: { ok: boolean; status: number | null; latencyMs: number | null; tlsDaysLeft: number | null; error: string | null; at: string } | null;
  uptime24h: number | null;
  uptime7d: number | null;
  uptime30d: number | null;
  latencyP50: number | null;
  latencyP95: number | null;
}
interface Result {
  at: string;
  ok: boolean;
  status: number | null;
  latencyMs: number | null;
  tlsDaysLeft: number | null;
  error: string | null;
}

export function ChecksTab() {
  const { canWrite } = useOpsPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [edit, setEdit] = useState<Check | 'new' | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['ops', 'checks'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Check[]>(`${OPS}/http-checks`, undefined, { signal }), refetchInterval: 30_000 });
  const sel = selected ?? q.data?.[0]?.id ?? null;
  const results = useQuery({ queryKey: ['ops', 'checkResults', sel], enabled: !!sel, queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Result[]>(`${OPS}/http-checks/${sel}/results`, undefined, { signal }), refetchInterval: 60_000 });
  const refresh = () => qc.invalidateQueries({ queryKey: ['ops', 'checks'] });
  const patch = useMutation({
    mutationFn: (v: { id: string; isActive: boolean }) => api.patch(`${OPS}/http-checks/${v.id}`, { isActive: v.isActive }),
    onMutate: (v) => toast.loading(v.isActive ? 'Retomando checagem…' : 'Pausando checagem…'),
    onSuccess: (_r, v, id) => { toast.success(v.isActive ? 'Checagem ativada.' : 'Checagem pausada.', { id }); refresh(); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const run = useMutation({
    mutationFn: (id: string) => api.post<Result>(`${OPS}/http-checks/${id}/run`),
    onMutate: () => toast.loading('Executando checagem…'),
    onSuccess: (r, _v, id) => {
      if (r.ok) toast.success(`Checagem OK (${ms(r.latencyMs)}).`, { id });
      else toast.error(`Falhou: ${r.error ?? r.status}`, { id });
      refresh();
      qc.invalidateQueries({ queryKey: ['ops', 'checkResults'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.del(`${OPS}/http-checks/${id}`),
    onMutate: () => toast.loading('Excluindo checagem…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Checagem excluída.', { id });
      refresh();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });

  const cols: Column<Check>[] = [
    { key: 'name', header: 'Nome', width: COLUMN_WIDTH.primary, render: (c) => <strong>{c.name}</strong> },
    { key: 'url', header: 'URL', render: (c) => <span className="small break-all">{c.method} {c.url}</span> },
    {
      key: 'status',
      header: 'Status atual', width: COLUMN_WIDTH.status,
      render: (c) =>
        !c.isActive ? <Badge tone="warning">Pausada</Badge> : !c.last ? <Badge tone="info">Aguardando</Badge> : c.last.ok ? <Badge tone="success">OK {c.last.status}</Badge> : <Hint content={c.last.error ?? ''}><span><Badge tone="danger">Falhando {c.last.status ?? ''}</Badge></span></Hint>,
    },
    { key: 'up', header: 'Uptime 24h / 7d / 30d', width: COLUMN_WIDTH.number, render: (c) => `${pctH(c.uptime24h)} · ${pctH(c.uptime7d)} · ${pctH(c.uptime30d)}` },
    { key: 'p95', header: 'Latência p95', width: COLUMN_WIDTH.number, align: 'right', render: (c) => ms(c.latencyP95) },
    { key: 'tls', header: 'Certificado expira em', width: COLUMN_WIDTH.date, render: (c) => (c.last?.tlsDaysLeft === null || c.last?.tlsDaysLeft === undefined ? '—' : <span className={c.last.tlsDaysLeft < 14 ? toneClass.bad : undefined}>{c.last.tlsDaysLeft} dias</span>) },
  ];
  const points = (results.data ?? []).map((r) => ({ t: chartTime(r.at, false), latencia: r.latencyMs, falha: r.ok ? null : r.latencyMs }));
  const incidents = (results.data ?? []).filter((r) => !r.ok).slice(-10).reverse();

  return (
    <div className="stack"><p className="muted">Escopo global: estas checagens HTTP pertencem à plataforma e não apenas ao servidor selecionado.</p>
      <Card
        title="Checagens HTTP"
        action={
          canWrite && (
            <AddButton label="Adicionar checagem" onClick={() => setEdit('new')} />
          )
        }
      >
        {q.isError ? (
          <ErrorCard error={q.error} onRetry={q.refetch} />
        ) : q.isLoading ? (
          <Skeleton height={20} count={4} />
        ) : !q.data?.length ? (
          <EmptyState compact title="Nenhuma checagem HTTP." description="Monitore a disponibilidade de URLs e a validade do certificado TLS." />
        ) : (
          <Table
            onBulkComplete={refresh}
            bulkActions={canWrite ? [
              { label: 'Executar checagens', run: row => api.post(`${OPS}/http-checks/${row.id}/run`) },
              { label: 'Ativar checagens', when: row => !row.isActive, run: row => api.patch(`${OPS}/http-checks/${row.id}`, { isActive: true }) },
              { label: 'Desativar checagens', when: row => row.isActive, run: row => api.patch(`${OPS}/http-checks/${row.id}`, { isActive: false }) },
              { label: 'Excluir checagens', danger: true, run: row => api.del(`${OPS}/http-checks/${row.id}`) },
            ] : []}
            columns={cols}
            rows={q.data}
            rowKey={(c) => c.id}
            onRowClick={(c) => setSelected(c.id)}
            actions={(c) =>
              canWrite ? (
                <div className="row flex-nowrap gap-[var(--space-2)]">
                  <IconButton label="Executar agora" icon={<Icon name="refresh" size={15} />} onClick={() => run.mutate(c.id)} />
                  <IconButton label={c.isActive ? 'Pausar' : 'Retomar'} icon={c.isActive ? <Icon name="pause" size={15} /> : <Icon name="play_arrow" size={15} />} onClick={() => patch.mutate({ id: c.id, isActive: !c.isActive })} />
                  <IconButton label="Editar" icon={<Icon name="edit" size={15} />} onClick={() => setEdit(c)} />
                  <IconButton
                    label="Excluir"
                    icon={<Icon name="delete" size={15} />}
                    onClick={async () => {
                      if (await confirm({ title: 'Excluir checagem?', message: `"${c.name}" e o histórico de resultados serão excluídos.`, danger: true, confirmLabel: 'Excluir' })) del.mutate(c.id);
                    }}
                  />
                </div>
              ) : null
            }
          />
        )}
      </Card>
      {sel && (
        <div className="grid-main-side">
          <Card title={`Latência (24h) — ${q.data?.find((c) => c.id === sel)?.name ?? ''}`} compact>
            <div className="h-[220px]">
              {results.isLoading ? (
                <Skeleton height={200} />
              ) : (
                <ChartContainer config={{}} className="h-full w-full aspect-auto" style={{ height: '100%' }}>
                  <LineChart data={points}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis dataKey="t" minTickGap={24} />
                    <YAxis width={44} unit=" ms" />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Line type="monotone" dataKey="latencia" name="Latência (ms)" stroke="var(--chart-3)" dot={false} isAnimationActive={false} />
                    <Line type="monotone" dataKey="falha" name="Falha" stroke="var(--color-red-600)" dot isAnimationActive={false} />
                  </LineChart>
                </ChartContainer>
              )}
            </div>
          </Card>
          <Card title="Incidentes recentes" compact>
            {!incidents.length ? (
              <p className="muted small">Nenhuma falha nas últimas 24 horas.</p>
            ) : (
              <ul className="stack-sm small m-0 pl-[var(--space-5)]">
                {incidents.map((r, i) => (
                  <li key={i}>
                    {dateTime(r.at)} — {r.error ?? `Status ${r.status}`}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
      {edit && <CheckModal check={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={refresh} />}
    </div>
  );
}

function CheckModal({ check, onClose, onSaved }: { check: Check | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useForm<OpsHttpCheckInput>({
    resolver: zodResolver(opsHttpCheckSchema) as any,
    defaultValues: check
      ? { name: check.name, url: check.url, method: check.method, expectedStatus: check.expectedStatus, timeoutMs: check.timeoutMs, intervalSeconds: check.intervalSeconds, keyword: check.keyword, checkTls: check.checkTls, isActive: check.isActive }
      : { name: '', url: 'https://', method: 'GET', expectedStatus: 200, timeoutMs: 5000, intervalSeconds: 60, keyword: '', checkTls: true, isActive: true },
  });
  useEffect(() => f.setFocus('name'), [f]);
  const save = useMutation({
    mutationFn: (v: OpsHttpCheckInput) => (check ? api.patch(`${OPS}/http-checks/${check.id}`, v) : api.post(`${OPS}/http-checks`, v)),
    onMutate: () => toast.loading('Salvando checagem…'),
    onSuccess: (_r, _v, id) => {
      toast.success(check ? 'Checagem atualizada.' : 'Checagem criada.', { id });
      onSaved();
      editor.commit();
      onClose();
    },
    onError: (e, _v, id) => applyApiErrors(e, f.setError, toast, id),
  });
  const editor = useEditorGuard(f.watch(), save.isPending);
  const requestClose = () => editor.close(onClose);
  const e = f.formState.errors;
  const formId = useId();
  return (
    <Modal
      open
      onClose={requestClose}
      title={check ? 'Editar checagem' : 'Nova checagem HTTP'}
      width={620}
      footer={
        <>
          <Button variant="outline" onClick={requestClose}>
            Cancelar
          </Button>
          <Button loading={save.isPending} type="submit" form={formId}>
            Salvar
          </Button>
        </>
      }
    >
      <form id={formId} className="stack-sm" onSubmit={f.handleSubmit((v) => save.mutate(v), onInvalid(toast))}>
        <Field label="Nome" required error={e.name?.message} htmlFor="ck-name">
          <TextInput id="ck-name" {...f.register('name')} invalid={!!e.name} />
        </Field>
        <Field label="URL" required error={e.url?.message} htmlFor="ck-url">
          <TextInput id="ck-url" {...f.register('url')} invalid={!!e.url} />
        </Field>
        <FormRow cols={3}>
          <Field label="Método" htmlFor="ck-method">
            <Select id="ck-method" {...f.register('method')} options={[{ value: 'GET', label: 'GET' }, { value: 'HEAD', label: 'HEAD' }]} />
          </Field>
          <Field label="Status esperado" required error={e.expectedStatus?.message} htmlFor="ck-status">
            <TextInput id="ck-status" type="number" {...f.register('expectedStatus')} invalid={!!e.expectedStatus} />
          </Field>
          <Field label="Timeout (ms)" required error={e.timeoutMs?.message} htmlFor="ck-timeout">
            <TextInput id="ck-timeout" type="number" {...f.register('timeoutMs')} invalid={!!e.timeoutMs} />
          </Field>
        </FormRow>
        <FormRow cols={2}>
          <Field label="Intervalo (s)" required error={e.intervalSeconds?.message} hint="30 a 3.600 segundos" htmlFor="ck-int">
            <TextInput id="ck-int" type="number" {...f.register('intervalSeconds')} invalid={!!e.intervalSeconds} />
          </Field>
          <Field label="Palavra-chave no corpo" error={e.keyword?.message} hint="Opcional (primeiros 64 KB)" htmlFor="ck-kw">
            <TextInput id="ck-kw" {...f.register('keyword')} />
          </Field>
        </FormRow>
        <Controller control={f.control} name={'checkTls'} render={({ field }) => <Checkbox name={field.name} ref={field.ref} checked={!!field.value} onCheckedChange={(checked) => field.onChange(checked === true)} onBlur={field.onBlur} label="Verificar a validade do certificado TLS" />} />
        <Controller control={f.control} name={'isActive'} render={({ field }) => <Checkbox name={field.name} ref={field.ref} checked={!!field.value} onCheckedChange={(checked) => field.onChange(checked === true)} onBlur={field.onBlur} label="Ativa" />} />
      </form>
    </Modal>
  );
}
