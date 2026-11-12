import { FinancialSettings } from '../settings/SettingsPage';
import { TabPanel, COLUMN_WIDTH } from '@orvya/ui';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { billingPath, officePath } from '../../paths';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Icon, Button, Card, Dropdown, Field, Kpi, KpiRow, Select, Skeleton, Switch, Tabs, TextInput, Textarea, Toolbar, useToast } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { dunningPolicySchema, type DunningPolicy } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { date, dateTime, money } from '@/lib/format';
import { applyApiErrors, onInvalid } from '@/lib/forms';
import { ActionModal, AdminTable, apiQuery, ErrorCard, StatusBadge, TenantLink, useQueryFilters, useSaPerms, type AdminPage } from '../../ui';
import { FilterItem } from '../../billing/shared';
import { usePlanOptions } from '../../components/tenant';

// Inadimplência — doc 06 §A.8 e §A.9.6.

interface Row {
  tenant: { id: string; name: string; status: string };
  plan: { code: string } | null;
  subscriptionId: string;
  overdueValue: string;
  oldestDueDate: string | null;
  daysOverdue: number;
  stage: number;
  stageLabel: string;
  nextAction: string | null;
  pausedUntil: string | null;
  lastContactAt: string | null;
}
type DunningPage = AdminPage<Row> & { kpis?: { overdueTotal: string; pastDueTenants: number; suspendedDelinquency: number; recovered30d: string } };

const DEFAULTS = { stage: '', overdueRange: '', plan: '', section: '' };
const STAGES = ['Sem pendência', '1º aviso', '2º aviso', 'Aviso de suspensão', 'Suspenso', 'Cancelado'];

/** Inadimplência: escritórios com pagamento em atraso e as regras da cobrança automática. */
export function DunningTab() {
  const f = useQueryFilters(DEFAULTS);
  const tab = f.values.section === 'policy' ? 'policy' : 'list';
  return (
    <>
            <Tabs idPrefix="tabs-dunningpage-1"
        value={tab}
        onChange={(k) => f.set({ section: k === 'policy' ? 'policy' : null })}
        items={[
          { key: 'list', label: 'Escritórios inadimplentes' },
          { key: 'policy', label: 'Regras de cobrança' },
        ]}
      /><TabPanel idPrefix="tabs-dunningpage-1" value={tab}>
      <div className="mt-5">{tab === 'list' ? <DunningList f={f} /> : <div className="stack"><PolicyForm /><FinancialSettings /></div>}</div>
    </TabPanel></>
  );
}

function DunningList({ f }: { f: ReturnType<typeof useQueryFilters<typeof DEFAULTS>> }) {
  const perms = useSaPerms();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { section: _section, ...rest } = f.values;
  const query = apiQuery(rest);
  const q = useQuery({ queryKey: ['sa', 'dunning', query], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<DunningPage>('/superadmin/dunning', query, { signal }), placeholderData: keepPreviousData });
  const plans = usePlanOptions();
  const [pause, setPause] = useState<Row | null>(null);
  const [reactivation, setReactivation] = useState<Row | null>(null);
  const [graceDays, setGraceDays] = useState('7');
  const [suspend, setSuspend] = useState<Row | null>(null);
  const k = q.data?.kpis;
  const refresh = () => qc.invalidateQueries({ queryKey: ['sa', 'dunning'] });

  const reactivate = useMutation({
    mutationFn: (r: Row) => api.post(`/superadmin/tenants/${r.tenant.id}/reactivate`, { graceDays: Number(graceDays) }),
    onMutate: () => toast.loading('Reativando escritório…'),
    onSuccess: (_r, _v, id) => {
      toast.success(`Escritório reativado com carência de ${graceDays} dias.`, { id });
      setReactivation(null);
      refresh();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });

  return (
    <>
      {k ? (
        <div className="mb-5">
          <KpiRow>
            <Kpi label="Valor vencido total" value={money(k.overdueTotal)} tone="danger" />
            <Kpi label="Escritórios inadimplentes" value={k.pastDueTenants} />
            <Kpi label="Suspensos por inadimplência" value={k.suspendedDelinquency} />
            <Kpi label="Recuperado (30 dias)" value={money(k.recovered30d)} tone="success" />
          </KpiRow>
        </div>
      ) : !q.isError && (
        <div className="mb-5"><Skeleton height={72} /></div>
      )}
      <Toolbar className="items-end">
        <FilterItem label="Etapa">
          <Select aria-label="Etapa" placeholder="Todas" value={f.values.stage} onChange={(e) => f.set({ stage: e.target.value })} options={STAGES.map((label, i) => ({ value: String(i), label }))} />
        </FilterItem>
        <FilterItem label="Dias de atraso">
          <Select
            aria-label="Dias de atraso"
            placeholder="Todos"
            value={f.values.overdueRange}
            onChange={(e) => f.set({ overdueRange: e.target.value })}
            options={['1-5', '6-15', '16-30', '31-60', '60+'].map((v) => ({ value: v, label: v === '60+' ? 'Mais de 60' : `${v.replace('-', ' a ')} dias` }))}
          />
        </FilterItem>
        <FilterItem label="Plano">
          <Select aria-label="Plano" placeholder={plans.placeholder} disabled={plans.isError} value={f.values.plan} onChange={(e) => f.set({ plan: e.target.value })} options={plans.options} />
        </FilterItem>
        {f.hasFilters && <Button variant="link" onClick={() => f.set({ stage: null, overdueRange: null, plan: null })}>Limpar filtros</Button>}
      </Toolbar>
      <AdminTable<Row>
        caption="Escritórios inadimplentes"
        query={q}
        filters={f}
        rowKey={(r) => r.subscriptionId}
        emptyText="Nenhum escritório inadimplente no momento."
        columns={[
          { key: 'tenant', header: 'Escritório', render: (r) => <span className="row"><TenantLink tenant={r.tenant} /><StatusBadge status={r.tenant.status} /></span> },
          { key: 'plan', header: 'Plano', width: COLUMN_WIDTH.short, render: (r) => r.plan?.code ?? '—' },
          { key: 'value', header: 'Valor vencido', width: COLUMN_WIDTH.money, align: 'right', render: (r) => money(r.overdueValue) },
          { key: 'oldest', header: 'Fatura mais antiga', width: COLUMN_WIDTH.code, render: (r) => (r.oldestDueDate ? `${date(r.oldestDueDate)} (${r.daysOverdue} dias)` : '—') },
          { key: 'stage', header: 'Etapa da cobrança', render: (r) => STAGES[r.stage] ?? r.stageLabel },
          { key: 'next', header: 'Próxima ação', render: (r) => r.nextAction ?? '—' },
          { key: 'paused', header: 'Pausada até', width: COLUMN_WIDTH.date, render: (r) => (r.pausedUntil ? date(r.pausedUntil) : '—') },
          { key: 'contact', header: 'Último contato', width: COLUMN_WIDTH.dateTime, render: (r) => (r.lastContactAt ? dateTime(r.lastContactAt) : '—') },
        ]}
        actions={(r) => (
          <Dropdown
            align="end"
            trigger={(p) => (
              <Button variant="ghost" aria-label="Ações" {...p} size="icon-sm">
                <Icon name="more_vert" size={16} />
              </Button>
            )}
            items={[
              { label: 'Abrir escritório', onClick: () => navigate(officePath(r.tenant.id)), hidden: !perms.canClients },
              { label: 'Selecionar cobrança para reenviar', onClick: () => navigate(billingPath('invoices', { tenantId: r.tenant.id, status: 'OVERDUE' })), hidden: !perms.canBilling },
              { label: 'Pausar cobrança automática', onClick: () => setPause(r), hidden: !perms.canBilling },
              { label: 'Suspender agora', onClick: () => setSuspend(r), hidden: !perms.canWrite || !perms.canClients || r.tenant.status === 'SUSPENDED', danger: true },
              { label: 'Reativar com carência', onClick: () => { setGraceDays('7'); setReactivation(r); }, hidden: !perms.canBilling || r.tenant.status !== 'SUSPENDED' },
            ]}
          />
        )}
      />
      {reactivation && <ActionModal open title={`Reativar ${reactivation.tenant.name}`} risk="warning" confirmLabel="Reativar escritório" onClose={() => setReactivation(null)} loading={reactivate.isPending} disabled={!/^\d+$/.test(graceDays) || Number(graceDays) > 60} onConfirm={() => reactivate.mutate(reactivation)}><Field label="Carência em dias" hint="De 0 a 60 dias. Sete dias são sugeridos; revise antes de confirmar."><TextInput aria-label="Carência em dias" type="number" min={0} max={60} value={graceDays} onChange={event => setGraceDays(event.target.value)} /></Field></ActionModal>}
      {pause && <PauseModal row={pause} onClose={() => setPause(null)} onDone={refresh} />}
      {suspend && <SuspendModal row={suspend} onClose={() => setSuspend(null)} onDone={refresh} />}
    </>
  );
}

function PauseModal({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [days, setDays] = useState('7');
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: () => api.post<{ dunningPausedUntil: string }>(`/superadmin/dunning/${row.tenant.id}/pause`, { days: Number(days), reason }),
    onMutate: () => toast.loading('Pausando cobrança automática…'),
    onSuccess: (r, _v, id) => {
      toast.success(`Cobrança automática pausada até ${date(r.dunningPausedUntil)}.`, { id });
      onDone();
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const n = Number(days);
  return (
    <ActionModal open onClose={onClose} title="Pausar cobrança automática?" risk="warning" confirmLabel="Pausar" onConfirm={() => m.mutate()} loading={m.isPending} disabled={!reason.trim() || !(n >= 1 && n <= 60)}>
      <p className="m-0">
        Os avisos e a suspensão automática de <strong>{row.tenant.name}</strong> ficarão pausados pelo período informado.
      </p>
      <Field label="Dias" required error={n >= 1 && n <= 60 ? undefined : 'Informe de 1 a 60 dias.'}>
        <TextInput aria-label="Dias" type="number" min={1} max={60} value={days} onChange={(e) => setDays(e.target.value)} />
      </Field>
      <Field label="Motivo" required>
        <Textarea aria-label="Motivo" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </ActionModal>
  );
}

function SuspendModal({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [detail, setDetail] = useState('');
  const m = useMutation({
    mutationFn: () => api.post(`/superadmin/tenants/${row.tenant.id}/suspend`, { reason: 'DELINQUENCY', detail: detail || null, notify: true }),
    onMutate: () => toast.loading('Suspendendo escritório…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Escritório suspenso.', { id });
      onDone();
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <ActionModal open onClose={onClose} title="Suspender escritório?" risk="danger" confirmLabel="Suspender" onConfirm={() => m.mutate()} loading={m.isPending}>
      <p className="m-0">
        <strong>{row.tenant.name}</strong> ficará em modo somente leitura para administradores e bloqueado para os demais usuários. Os administradores serão notificados por e-mail.
      </p>
      <Field label="Detalhe">
        <Textarea aria-label="Detalhe" value={detail} onChange={(e) => setDetail(e.target.value)} />
      </Field>
    </ActionModal>
  );
}

type PolicyValues = z.input<typeof dunningPolicySchema>;
const toList = (s: string) => s.split(/[,;\s]+/).filter(Boolean).map(Number);

function PolicyForm() {
  const toast = useToast();
  const perms = useSaPerms();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['sa', 'dunning', 'policy'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<DunningPolicy>('/superadmin/dunning/policy', undefined, { signal }) });
  const form = useForm<PolicyValues>({ resolver: zodResolver(dunningPolicySchema) });
  const [after, setAfter] = useState('');
  useEffect(() => {
    if (q.data && !editor.dirty) {
      editor.hydrate();
      form.reset(q.data);
      setAfter(q.data.overdueNoticeDays.join(', '));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);
  const m = useMutation({
    mutationFn: (v: unknown) => api.put('/superadmin/dunning/policy', v),
    onMutate: () => toast.loading('Salvando regras de cobrança…'),
    onSuccess: (_r, _v, id) => {
      editor.commit();
      toast.success('Regras de cobrança salvas.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'dunning', 'policy'] });
    },
    onError: (e, _v, id) => applyApiErrors(e, form.setError, toast, id),
  });
  const editor = useEditorGuard({ values: form.watch(), after }, m.isPending);
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (!q.data) return <Card><Skeleton count={6} /></Card>;
  const w = form.watch();
  const e = form.formState.errors;
  const ro = !perms.canBilling;
  const timeline: [number, string][] = ([
    ...toList(after).filter(Number.isFinite).map((d, i) => [d, `E-mail de fatura vencida (${i + 1}º aviso)`] as [number, string]),
    [Number(w.suspendAfterDays ?? 15), 'Suspensão do escritório (inadimplência)'] as [number, string],
    ...(Number(w.cancelAfterDays ?? 0) > 0 ? ([[Number(w.cancelAfterDays), 'Cancelamento da assinatura']] as [number, string][]) : []),
  ] as [number, string][]).sort((a, b) => a[0] - b[0]);

  return (
    <div className="grid-main-side">
      <Card title="Cobrança automática">
        <form
          className="stack-sm"
          onSubmit={form.handleSubmit(
            (v) => m.mutate(v),
            onInvalid(toast),
          )}
        >
          <Controller control={form.control} name="enabled" render={({ field }) => <Switch checked={!!field.value} disabled={ro} onChange={field.onChange} label="Cobrança automática ativa" />} />
          <p className="muted">Lembretes antes do vencimento são enviados pelo chat e configurados em Suporte por IA → Suporte do aplicativo.</p>
          <DaySchedule label="Avisar após o vencimento" values={toList(after)} suffix="dias de atraso" disabled={ro} error={e.overdueNoticeDays?.message} onChange={days => { setAfter(days.join(', ')); form.setValue('overdueNoticeDays', days, { shouldDirty: true }); }} />
          <p className="muted">Uma cobrança não paga é considerada vencida após a data de vencimento. Os avisos e as medidas abaixo seguem os dias de atraso.</p>
          <div className="grid-2">
            <Field label="Suspender após (dias)" error={e.suspendAfterDays?.message}>
              <TextInput aria-label="Suspender após" type="number" min={1} max={90} disabled={ro} {...form.register('suspendAfterDays')} />
            </Field>
            <Field label="Cancelar após (dias, 0 = nunca)" error={e.cancelAfterDays?.message}>
              <TextInput aria-label="Cancelar após" type="number" min={0} disabled={ro} {...form.register('cancelAfterDays')} />
            </Field>
          </div>
          <Controller control={form.control} name="notifyAllAdmins" render={({ field }) => <Switch checked={!!field.value} disabled={ro} onChange={field.onChange} label="Notificar todos os administradores do escritório" />} />
          <Controller control={form.control} name="skipComplimentary" render={({ field }) => <Switch checked={!!field.value} disabled={ro} onChange={field.onChange} label="Ignorar cortesias" />} />
          {!ro && (
            <div className="form-actions">
              <Button variant="outline" disabled={m.isPending} onClick={() => editor.close(() => { editor.hydrate(); form.reset(q.data); setAfter(q.data!.overdueNoticeDays.join(', ')); })}>Cancelar</Button>
              <Button type="submit" loading={m.isPending}>
                Salvar regras
              </Button>
            </div>
          )}
        </form>
      </Card>
      <Card title="Como ficará a cobrança">
        <ol className="m-0 flex list-none flex-col gap-3 p-0">
          <li className="pl-4">
            <strong>Dia do vencimento</strong> — vencimento da fatura
          </li>
          {timeline.map(([d, label], i) => (
            <li key={i} className={cn('border-l-[3px] pl-4', label.startsWith('Suspensão') || label.startsWith('Cancelamento') ? 'border-l-destructive' : 'border-l-muted-foreground')}>
              <strong>{d === 0 ? 'No vencimento' : `${d} ${d === 1 ? 'dia' : 'dias'} após o vencimento`}</strong> — {label}
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}

function DaySchedule({ label, values, suffix, disabled, error, onChange }: { label: string; values: number[]; suffix: string; disabled: boolean; error?: string; onChange: (values: number[]) => void }) {
  return <Field label={label} error={error}><div className="stack-sm">{values.map((value, i) => <div className="row" key={i}><TextInput aria-label={`${label} ${i + 1}`} type="number" min={0} max={90} disabled={disabled} value={String(value)} onChange={e => onChange(values.map((current, j) => j === i ? Number(e.target.value) : current))} /><span>{suffix}</span>{!disabled && <Button variant="outline" onClick={() => onChange(values.filter((_, j) => i !== j))}>Remover aviso</Button>}</div>)}{!disabled && <Button variant="link" onClick={() => onChange([...values, Math.min(90, (values.length ? Math.max(...values) : 0) + 1)])}>Adicionar aviso</Button>}</div></Field>;
}
