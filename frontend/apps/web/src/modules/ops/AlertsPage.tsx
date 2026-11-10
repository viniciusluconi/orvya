import { AddButton } from '@/components/AddButton';
import { Controller } from 'react-hook-form';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { TabPanel, COLUMN_WIDTH } from '@orvya/ui';
import { combineDateTime } from '@/lib/format';
import { useState, useId } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon, Badge, Counter, Button, Card, Checkbox, Dropdown, EmptyState, Field, FormRow, IconButton, Modal, PageHeader, Pagination, Select, Skeleton, Table, Tabs, TextInput, useConfirm, useToast, type Column } from '@orvya/ui';
import { OPS_ALERT_METRIC_INFO, OPS_ALERT_METRICS, OPS_ALERT_STATE_LABEL, OPS_SEVERITIES, OPS_SEVERITY_LABEL, opsAlertRuleSchema, type OpsAlertMetric, type OpsAlertRuleInput } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { applyApiErrors, onInvalid } from '@/lib/forms';
import { OPS, useOpsPerms, useServers, type Page } from './api';
import { ErrorCard, SeverityBadge, toolbarClass, toneClass } from './components';
import { dateTime, forSecondsH } from './fmt';

interface Rule {
  id: string;
  name: string;
  serverId: string | null;
  metric: OpsAlertMetric;
  selector: { mount?: string; iface?: string; container?: string; checkId?: string } | null;
  operator: '>' | '<';
  threshold: number;
  forSeconds: number;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  channel: 'email' | 'webhook';
  target: string;
  cooldownSeconds: number;
  silencedUntil: string | null;
  state: 'OK' | 'PENDING' | 'FIRING';
  stateSince: string | null;
  isActive: boolean;
}
interface FiringRule extends Rule {
  serverName: string | null;
  value: number | null;
}
interface AlertEvent {
  id: string;
  ruleId: string;
  ruleName: string;
  severity: string | null;
  serverName: string | null;
  fromState: string;
  toState: string;
  value: number | null;
  notified: boolean;
  createdAt: string;
}

type Tab = 'firing' | 'rules' | 'history';

export function conditionText(r: Pick<Rule, 'metric' | 'operator' | 'threshold' | 'forSeconds' | 'selector'>) {
  const info = OPS_ALERT_METRIC_INFO[r.metric];
  const sel = r.selector?.mount ?? r.selector?.iface ?? r.selector?.container ?? '';
  const base = info.threshold ? `${r.operator} ${r.threshold.toLocaleString('pt-BR')}${info.unit === '%' ? '%' : info.unit ? ` ${info.unit}` : ''}` : 'ocorrendo';
  return `${info.label}${sel ? ` (${sel})` : ''} ${base} por ${forSecondsH(r.forSeconds)}`;
}

const STATE_TONE = { OK: 'success', PENDING: 'warning', FIRING: 'danger', RESOLVED: 'success' } as const;
const StateTag = ({ state }: { state: string }) => <Badge tone={STATE_TONE[state as keyof typeof STATE_TONE] ?? 'neutral'}>{OPS_ALERT_STATE_LABEL[state] ?? state}</Badge>;

/** /superadmin/ops/alerts (doc 06 §B.8.3). */
export default function AlertsPage() {
  const [sp, setSp] = useSearchParams();
  const tab = (['firing', 'rules', 'history'].includes(sp.get('tab') ?? '') ? sp.get('tab') : 'firing') as Tab;
  const firing = useQuery({ queryKey: ['ops', 'alerts', 'firing'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<FiringRule[]>(`${OPS}/alerts/firing`, undefined, { signal }), refetchInterval: 30_000 });
  const nFiring = (firing.data ?? []).filter((r) => r.state === 'FIRING').length;
  return (
    <div className="stack">
      <PageHeader title="Alertas" subtitle="Avisos automáticos quando um servidor ou serviço sai do normal. As regras são avaliadas a cada minuto." />
      <Tabs<Tab> idPrefix="tabs-alertspage-1"
        ariaLabel="Alertas"
        value={tab}
        onChange={(k) => setSp(k === 'firing' ? {} : { tab: k }, { replace: true })}
        items={[
          { key: 'firing', label: 'Disparados', badge: nFiring ? <Counter value={nFiring} red /> : undefined },
          { key: 'rules', label: 'Regras' },
          { key: 'history', label: 'Histórico' },
        ]}
      /><TabPanel idPrefix="tabs-alertspage-1" value={tab}>
      {tab === 'firing' ? <FiringTab q={firing} /> : tab === 'rules' ? <RulesTab /> : <HistoryTab />}
    </TabPanel></div>
  );
}

function useSilence() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; until: string | null }) => api.post(`${OPS}/alert-rules/${v.id}/silence`, { until: v.until }),
    onMutate: (v) => toast.loading(v.until ? 'Silenciando alerta…' : 'Removendo silêncio…'),
    onSuccess: (_r, v, id) => {
      toast.success(v.until ? 'Alerta silenciado.' : 'Silêncio removido.', { id });
      qc.invalidateQueries({ queryKey: ['ops', 'alerts'] });
      qc.invalidateQueries({ queryKey: ['ops', 'rules'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
}

function SilenceMenu({ rule }: { rule: Rule }) {
  const silence = useSilence();
  const [custom, setCustom] = useState(false);
  const [until, setUntil] = useState('');
  const h = (n: number) => new Date(Date.now() + n * 3600e3).toISOString();
  return (
    <>
      <Dropdown
        align="end"
        trigger={(p) => (
          <Button {...p} disabled={silence.isPending} size="sm" variant="outline" icon={<Icon name="notifications_off" size={14} />}>
            Silenciar
          </Button>
        )}
        items={[
          { label: 'Por 1 hora', onClick: () => silence.mutate({ id: rule.id, until: h(1) }) },
          { label: 'Por 4 horas', onClick: () => silence.mutate({ id: rule.id, until: h(4) }) },
          { label: 'Por 24 horas', onClick: () => silence.mutate({ id: rule.id, until: h(24) }) },
          { label: 'Até uma data...', onClick: () => setCustom(true) },
          { label: 'Remover silêncio', hidden: !rule.silencedUntil, onClick: () => silence.mutate({ id: rule.id, until: null }) },
        ]}
      />
      <Modal
        open={custom}
        onClose={() => { if (!silence.isPending) setCustom(false); }}
        title="Silenciar até"
        footer={
          <>
            <Button variant="outline" onClick={() => setCustom(false)}>
              Cancelar
            </Button>
            <Button
              disabled={!until || !Number.isFinite(new Date(until).getTime()) || new Date(combineDateTime(until.slice(0, 10), until.slice(11, 16))).getTime() <= Date.now()}
              loading={silence.isPending}
              onClick={() => {
                silence.mutate({ id: rule.id, until: combineDateTime(until.slice(0, 10), until.slice(11, 16)) }, { onSuccess: () => setCustom(false) });
              }}
            >
              Silenciar
            </Button>
          </>
        }
      >
        <Field label="Data e hora" required htmlFor="sil-until" hint="O alerta continua sendo avaliado e registrado, mas não notifica.">
          <TextInput id="sil-until" type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} />
        </Field>
      </Modal>
    </>
  );
}

function FiringTab({ q }: { q: ReturnType<typeof useQuery<FiringRule[]>> }) {
  const { canWrite } = useOpsPerms();
  const [, setSp] = useSearchParams();
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  const cols: Column<FiringRule>[] = [
    { key: 'rule', header: 'Regra', render: (r) => <strong>{r.name}</strong> },
    { key: 'cond', header: 'Condição', render: (r) => <span className="small">{conditionText(r)}</span> },
    { key: 'server', header: 'Servidor', render: (r) => r.serverName ?? 'Todos' },
    { key: 'sev', header: 'Severidade', width: COLUMN_WIDTH.status, render: (r) => <SeverityBadge severity={r.severity} label={OPS_SEVERITY_LABEL[r.severity]} /> },
    { key: 'state', header: 'Estado', width: COLUMN_WIDTH.status, render: (r) => <StateTag state={r.state} /> },
    { key: 'value', header: 'Valor atual', width: COLUMN_WIDTH.money, align: 'right', render: (r) => (r.value === null ? '—' : r.value.toLocaleString('pt-BR')) },
    { key: 'since', header: 'Desde', width: COLUMN_WIDTH.dateTime, render: (r) => dateTime(r.stateSince) },
    { key: 'sil', header: 'Silenciada até', width: COLUMN_WIDTH.dateTime, render: (r) => (r.silencedUntil && new Date(r.silencedUntil) > new Date() ? dateTime(r.silencedUntil) : '—') },
  ];
  return (
    <Card>
      {q.isLoading ? (
        <Skeleton height={20} count={4} />
      ) : !q.data?.length ? (
        <EmptyState compact title="Nenhum alerta disparado." description="Tudo certo: nenhuma regra está em estado pendente ou disparado." illustration={null} />
      ) : (
        <Table
          columns={cols}
          rows={q.data}
          rowKey={(r) => r.id}
          actions={(r) => (
            <div className="row flex-nowrap">
              {canWrite && <SilenceMenu rule={r} />}
              <Button size="sm" variant="link" onClick={() => setSp({ tab: 'rules' }, { replace: true })}>
                Ver regra
              </Button>
            </div>
          )}
        />
      )}
    </Card>
  );
}

function RulesTab() {
  const { canWrite } = useOpsPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const servers = useServers();
  const [edit, setEdit] = useState<{ rule: Rule | null; duplicate?: boolean } | null>(null);
  const [delivered, setDelivered] = useState<{ channel: string; target: string; ok: boolean; error?: string }[] | null>(null);
  const q = useQuery({ queryKey: ['ops', 'rules'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Rule[]>(`${OPS}/alert-rules`, undefined, { signal }), refetchInterval: 60_000 });
  const del = useMutation({
    mutationFn: (id: string) => api.del(`${OPS}/alert-rules/${id}`),
    onMutate: () => toast.loading('Excluindo regra…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Regra excluída.', { id });
      qc.invalidateQueries({ queryKey: ['ops', 'rules'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  // O detalhe por canal fica no modal de resultado; o desfecho do teste vem no toast.
  const test = useMutation({
    mutationFn: (id: string) => api.post<{ delivered: { channel: string; target: string; ok: boolean; error?: string }[] }>(`${OPS}/alert-rules/${id}/test`),
    onMutate: () => toast.loading('Enviando notificação de teste…'),
    onSuccess: (r, _v, id) => {
      setDelivered(r.delivered);
      if (r.delivered.some((delivery) => !delivery.ok)) toast.warning('Alguns canais falharam. Confira o resultado do teste.', { id });
      else toast.success('Teste de notificação concluído.', { id });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const serverName = (id: string | null) => (id ? (servers.data?.find((x) => x.id === id)?.name ?? id) : 'Todos');
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  const cols: Column<Rule>[] = [
    { key: 'name', header: 'Nome', render: (r) => <strong>{r.name}</strong> },
    { key: 'metric', header: 'O que é monitorado', render: (r) => `${OPS_ALERT_METRIC_INFO[r.metric]?.label ?? r.metric}${r.selector?.mount ?? r.selector?.iface ?? r.selector?.container ? ` · ${r.selector?.mount ?? r.selector?.iface ?? r.selector?.container}` : ''}` },
    { key: 'cond', header: 'Condição', render: (r) => <span className="small">{conditionText(r)}</span> },
    { key: 'server', header: 'Servidor', render: (r) => serverName(r.serverId) },
    { key: 'sev', header: 'Severidade', width: COLUMN_WIDTH.status, render: (r) => <SeverityBadge severity={r.severity} label={OPS_SEVERITY_LABEL[r.severity]} /> },
    { key: 'channel', header: 'Canais', render: (r) => <span className="small">{r.channel === 'email' ? `E-mail: ${r.target || 'todos os administradores'}` : `Webhook: ${r.target}`}</span> },
    { key: 'state', header: 'Estado', width: COLUMN_WIDTH.status, render: (r) => <StateTag state={r.state} /> },
    { key: 'sil', header: 'Silenciada até', width: COLUMN_WIDTH.dateTime, render: (r) => (r.silencedUntil && new Date(r.silencedUntil) > new Date() ? dateTime(r.silencedUntil) : '—') },
    { key: 'active', header: 'Ativa', width: COLUMN_WIDTH.short, render: (r) => (r.isActive ? 'Sim' : 'Não') },
  ];
  return (
    <Card
      title="Regras"
      action={
        canWrite && (
          <AddButton label="Adicionar regra" onClick={() => setEdit({ rule: null })} />
        )
      }
    >
      {q.isLoading ? (
        <Skeleton height={20} count={6} />
      ) : !q.data?.length ? (
        <EmptyState compact title="Nenhuma regra de alerta." description="Crie regras para ser avisado quando CPU, memória, disco ou serviços saírem do normal." illustration={null} />
      ) : (
        <Table
          columns={cols}
          rows={q.data}
          rowKey={(r) => r.id}
          actions={(r) =>
            canWrite ? (
              <div className="row flex-nowrap gap-[var(--space-1)]">
                <IconButton label="Editar" icon={<Icon name="edit" size={15} />} onClick={() => setEdit({ rule: r })} />
                <Dropdown
                  align="end"
                  trigger={(p) => (
                    <Button {...p} variant="ghost" aria-label={`Mais ações de ${r.name}`} size="icon">
                      <Icon name="more_vert" size={15} />
                    </Button>
                  )}
                  items={[
                    { label: 'Duplicar', icon: <Icon name="content_copy" size={14} />, onClick: () => setEdit({ rule: r, duplicate: true }) },
                    { label: 'Testar notificação', icon: <Icon name="send" size={14} />, onClick: () => test.mutate(r.id) },
                    {
                      label: 'Excluir',
                      icon: <Icon name="delete" size={14} />,
                      danger: true,
                      onClick: async () => {
                        if (await confirm({ title: 'Excluir regra?', message: `"${r.name}" deixará de ser avaliada.`, danger: true, confirmLabel: 'Excluir' })) del.mutate(r.id);
                      },
                    },
                  ]}
                />
              </div>
            ) : null
          }
        />
      )}
      {edit && <RuleModal rule={edit.rule} duplicate={edit.duplicate} onClose={() => setEdit(null)} />}
      <Modal open={!!delivered} onClose={() => setDelivered(null)} title="Notificação de teste" footer={<Button variant="outline" onClick={() => setDelivered(null)}>Fechar</Button>}>
        {!delivered?.length ? (
          <p>Nenhum destinatário configurado.</p>
        ) : (
          <ul className="stack-sm m-0 pl-[var(--space-5)]">
            {delivered.map((d, i) => (
              <li key={i}>
                {d.channel === 'email' ? 'E-mail' : 'Webhook'} {d.target}: {d.ok ? <span className={toneClass.ok}>enviado</span> : <span className={toneClass.bad}>falhou{d.error ? ` (${d.error})` : ''}</span>}
              </li>
            ))}
          </ul>
        )}
      </Modal>
    </Card>
  );
}

function RuleModal({ rule, duplicate, onClose }: { rule: Rule | null; duplicate?: boolean; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const servers = useServers();
  const checks = useQuery({ queryKey: ['ops', 'checks'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ id: string; name: string }[]>(`${OPS}/http-checks`, undefined, { signal }) });
  const f = useForm<OpsAlertRuleInput>({
    resolver: zodResolver(opsAlertRuleSchema) as any,
    defaultValues: rule
      ? { ...rule, name: duplicate ? `${rule.name} (cópia)` : rule.name, serverId: rule.serverId ?? '', selector: rule.selector ?? {} }
      : { name: '', serverId: '', metric: 'cpu', selector: {}, operator: '>', threshold: 90, forSeconds: 300, severity: 'WARNING', channel: 'email', target: '', cooldownSeconds: 3600, isActive: true },
  });
  const metric = f.watch('metric') as OpsAlertMetric;
  const channel = f.watch('channel');
  const info = OPS_ALERT_METRIC_INFO[metric];
  const save = useMutation({
    mutationFn: (v: OpsAlertRuleInput) => {
      const key = info.selector;
      const sel = key && (v.selector as any)?.[key] ? { [key]: (v.selector as any)[key] } : null;
      const body = { ...v, serverId: v.serverId || null, selector: sel };
      return rule && !duplicate ? api.patch(`${OPS}/alert-rules/${rule.id}`, body) : api.post(`${OPS}/alert-rules`, body);
    },
    onMutate: () => toast.loading('Salvando regra…'),
    onSuccess: (_r, _v, id) => {
      toast.success(rule && !duplicate ? 'Regra atualizada.' : 'Regra criada.', { id });
      qc.invalidateQueries({ queryKey: ['ops', 'rules'] });
      editor.commit();
      onClose();
    },
    onError: (e, _v, id) => applyApiErrors(e, f.setError, toast, id),
  });
  const editor = useEditorGuard(f.watch(), save.isPending);
  const requestClose = () => editor.close(onClose);
  const e = f.formState.errors as any;
  const formId = useId();
  return (
    <Modal
      open
      onClose={requestClose}
      title={rule && !duplicate ? 'Editar regra' : 'Adicionar regra de alerta'}
      width={680}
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
        <Field label="Nome" required error={e.name?.message} htmlFor="ar-name">
          <TextInput id="ar-name" {...f.register('name')} invalid={!!e.name} />
        </Field>
        <FormRow cols={2}>
          <Field label="Servidor" htmlFor="ar-server" hint={['mail_age', 'webhook_age', 'signature_expiry', 'index_failures'].includes(f.watch('metric')) ? 'Esta métrica abrange toda a plataforma.' : undefined}>
            <Select id="ar-server" disabled={['mail_age', 'webhook_age', 'signature_expiry', 'index_failures'].includes(f.watch('metric'))} {...f.register('serverId')} placeholder="Todos" options={(servers.data ?? []).map((x) => ({ value: x.id, label: x.name }))} />
          </Field>
          <Field label="O que monitorar" required error={e.metric?.message} htmlFor="ar-metric">
            <Select id="ar-metric" {...f.register('metric')} options={OPS_ALERT_METRICS.map((m) => ({ value: m, label: OPS_ALERT_METRIC_INFO[m].label }))} />
          </Field>
        </FormRow>
        {info.selector === 'mount' && (
          <Field label="Partição do disco" hint="Padrão: /" htmlFor="ar-mount">
            <TextInput id="ar-mount" placeholder="/" {...f.register('selector.mount')} />
          </Field>
        )}
        {info.selector === 'iface' && (
          <Field label="Interface de rede" hint="Em branco: soma das interfaces físicas." htmlFor="ar-iface">
            <TextInput id="ar-iface" placeholder="eth0" {...f.register('selector.iface')} />
          </Field>
        )}
        {info.selector === 'container' && (
          <Field label="Contêiner" required error={e.selector?.container?.message} htmlFor="ar-ct">
            <TextInput id="ar-ct" placeholder="orvya-api-1" {...f.register('selector.container')} invalid={!!e.selector?.container} />
          </Field>
        )}
        {info.selector === 'checkId' && (
          <Field label="Checagem HTTP" htmlFor="ar-check">
            <Select id="ar-check" {...f.register('selector.checkId')} placeholder="Qualquer checagem" options={(checks.data ?? []).map((c) => ({ value: c.id, label: c.name }))} />
          </Field>
        )}
        <FormRow cols={3}>
          {info.threshold && (
            <>
              <Field label="Operador" htmlFor="ar-op">
                <Select id="ar-op" {...f.register('operator')} options={[{ value: '>', label: 'maior que (>)' }, { value: '<', label: 'menor que (<)' }]} />
              </Field>
              <Field label={`Valor limite${info.unit ? ` (${info.unit})` : ''}`} required error={e.threshold?.message} htmlFor="ar-th">
                <TextInput id="ar-th" type="number" step="any" {...f.register('threshold')} invalid={!!e.threshold} />
              </Field>
            </>
          )}
          <Field label="Manter por (segundos)" required error={e.forSeconds?.message} hint="De 60 a 86.400. Evita avisos por oscilações curtas." htmlFor="ar-for">
            <TextInput id="ar-for" type="number" {...f.register('forSeconds')} invalid={!!e.forSeconds} />
          </Field>
        </FormRow>
        <FormRow cols={2}>
          <Field label="Severidade" required htmlFor="ar-sev">
            <Select id="ar-sev" {...f.register('severity')} options={OPS_SEVERITIES.map((v) => ({ value: v, label: OPS_SEVERITY_LABEL[v] }))} />
          </Field>
          <Field label="Repetir a cada (segundos)" error={e.cooldownSeconds?.message} hint="Reenvia o aviso enquanto o alerta continuar disparado (padrão: 3.600)." htmlFor="ar-cd">
            <TextInput id="ar-cd" type="number" {...f.register('cooldownSeconds')} invalid={!!e.cooldownSeconds} />
          </Field>
        </FormRow>
        <FormRow cols={2}>
          <Field label="Canal" required htmlFor="ar-ch">
            <Select id="ar-ch" {...f.register('channel')} options={[{ value: 'email', label: 'E-mail' }, { value: 'webhook', label: 'Webhook (HTTPS)' }]} />
          </Field>
          <Field
            label={channel === 'webhook' ? 'URL do webhook' : 'E-mails'}
            required={channel === 'webhook'}
            error={e.target?.message}
            hint={channel === 'webhook' ? 'Recebe uma chamada POST em JSON, assinada (X-Orvya-Signature).' : 'Separados por vírgula. Em branco: todos os administradores.'}
            htmlFor="ar-target"
          >
            <TextInput id="ar-target" {...f.register('target')} invalid={!!e.target} />
          </Field>
        </FormRow>
        <Controller control={f.control} name={'isActive'} render={({ field }) => <Checkbox name={field.name} ref={field.ref} checked={!!field.value} onCheckedChange={(checked) => field.onChange(checked === true)} onBlur={field.onBlur} label="Ativa" />} />
      </form>
    </Modal>
  );
}

function HistoryTab() {
  const rules = useQuery({ queryKey: ['ops', 'rules'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Rule[]>(`${OPS}/alert-rules`, undefined, { signal }) });
  const [ruleId, setRuleId] = useState('');
  const [severity, setSeverity] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(30);
  const q = useQuery({
    queryKey: ['ops', 'alerts', 'events', ruleId, severity, from, to, page, pageSize],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Page<AlertEvent>>(`${OPS}/alerts/events`, {
        ruleId: ruleId || undefined,
        severity: severity || undefined,
        from: from ? new Date(`${from}T00:00:00-03:00`).toISOString() : undefined,
        to: to ? new Date(`${to}T23:59:59-03:00`).toISOString() : undefined,
        page,
        pageSize,
      }, { signal }),
    placeholderData: (p) => p,
  });
  const filtered = !!(ruleId || severity || from || to);
  const cols: Column<AlertEvent>[] = [
    { key: 'date', header: 'Data', width: COLUMN_WIDTH.date, render: (e) => dateTime(e.createdAt) },
    { key: 'rule', header: 'Regra', render: (e) => e.ruleName },
    { key: 'sev', header: 'Severidade', width: COLUMN_WIDTH.status, render: (e) => (e.severity ? <SeverityBadge severity={e.severity} label={OPS_SEVERITY_LABEL[e.severity]} /> : '—') },
    { key: 'server', header: 'Servidor', render: (e) => e.serverName ?? '—' },
    { key: 'tr', header: 'Mudança', render: (e) => <span className="row flex-nowrap gap-[var(--space-2)]"><StateTag state={e.fromState} /><Icon name="arrow_forward" size={14} /><StateTag state={e.toState} /></span> },
    { key: 'value', header: 'Valor', width: COLUMN_WIDTH.money, align: 'right', render: (e) => (e.value === null ? '—' : e.value.toLocaleString('pt-BR')) },
    { key: 'notified', header: 'Notificado', render: (e) => (e.notified ? 'Sim' : 'Não') },
  ];
  return (
    <Card>
      <div className={toolbarClass}>
        <Field label="Regra" htmlFor="ev-rule">
          <Select id="ev-rule" value={ruleId} onChange={(e) => (setRuleId(e.target.value), setPage(1))} placeholder="Todas" options={(rules.data ?? []).map((r) => ({ value: r.id, label: r.name }))} />
        </Field>
        <Field label="Severidade" htmlFor="ev-sev">
          <Select id="ev-sev" value={severity} onChange={(e) => (setSeverity(e.target.value), setPage(1))} placeholder="Todas" options={OPS_SEVERITIES.map((v) => ({ value: v, label: OPS_SEVERITY_LABEL[v] }))} />
        </Field>
        <Field label="De" htmlFor="ev-from">
          <TextInput id="ev-from" type="date" value={from} onChange={(e) => (setFrom(e.target.value), setPage(1))} />
        </Field>
        <Field label="Até" htmlFor="ev-to">
          <TextInput id="ev-to" type="date" value={to} onChange={(e) => (setTo(e.target.value), setPage(1))} />
        </Field>
        {filtered && (
          <Button variant="link" onClick={() => (setRuleId(''), setSeverity(''), setFrom(''), setTo(''), setPage(1))}>
            Limpar filtros
          </Button>
        )}
      </div>
      {q.isError ? (
        <ErrorCard error={q.error} onRetry={q.refetch} />
      ) : q.isLoading || !q.data ? (
        <Skeleton height={20} count={6} />
      ) : !q.data.data.length ? (
        <EmptyState compact illustration={null} title={filtered ? 'Nenhum resultado para os filtros aplicados.' : 'Nenhuma mudança de estado registrada.'} />
      ) : (
        <>
          <Table columns={cols} rows={q.data.data} rowKey={(e) => e.id} />
          <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} onPageSize={(n) => (setPageSize(n), setPage(1))} />
        </>
      )}
    </Card>
  );
}
