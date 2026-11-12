import { CancelSubscriptionModal } from '../../billing/CancelSubscriptionModal';
import { FilterSearchInput } from '../../ui';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { officePath } from '../../paths';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon, Button, Checkbox, Dropdown, Field, RadioGroup, Select, Sub, Toolbar, useToast, COLUMN_WIDTH } from '@orvya/ui';
import { copyText } from '@/lib/clipboard';
import { planBillingType, SUBSCRIPTION_STATUS_LABEL } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { date, money } from '@/lib/format';
import { ActionModal, AdminTable, apiQuery, CsvButton, StatusBadge, TenantLink, useQueryFilters, useSaPerms, type AdminPage } from '../../ui';
import { ChangePlanModal } from '../../billing/ChangePlanModal';
import { BILLING_TYPE_OPTIONS, billingTypeLabel, FilterItem } from '../../billing/shared';
import { usePlanOptions } from '../../components/tenant';
import { CYCLE_OPTIONS, cycleLabel } from '../../format';

// Assinaturas — doc 05 §4.6 + doc 06 §A.9.1.

interface SubRow {
  id: string;
  tenant: { id: string; name: string };
  plan: { code: string; name: string };
  cycle: 'MONTHLY' | 'YEARLY';
  value: string | null;
  monthlyValue: string | null;
  customPrice: string | null;
  isComplimentary: boolean;
  status: string;
  billingType: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  pendingPlan: { code: string; name: string } | null;
  pendingChangeAt: string | null;
  cancelAt: string | null;
  asaasSubscriptionId: string | null;
}

const DEFAULTS = { status: '', plan: '', cycle: '', billingType: '', scheduled: '', complimentary: '', q: '' };
type Act = 'plan' | 'billingType' | 'cancel' | 'reactivate' | 'sync' | 'unschedule' | 'abandon';

/** Assinaturas comerciais dos escritórios: plano, ciclo, valor, situação e mudanças agendadas. */
export function SubscriptionsTab() {
  const f = useQueryFilters(DEFAULTS);
  const perms = useSaPerms();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const query = apiQuery(f.values);
  const q = useQuery({ queryKey: ['sa', 'subscriptions', query], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<AdminPage<SubRow>>('/superadmin/subscriptions', query, { signal }), placeholderData: keepPreviousData });
  const plans = usePlanOptions();
  const toast = useToast();
  const [act, setAct] = useState<{ s: SubRow; a: Act } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['sa', 'subscriptions'] });

  return (
    <>
      <Toolbar className="mb-4 items-end">
        <FilterItem label="Status">
          <Select aria-label="Status" placeholder="Todos" value={f.values.status} onChange={(e) => f.set({ status: e.target.value })} options={Object.entries(SUBSCRIPTION_STATUS_LABEL).map(([value, label]) => ({ value, label }))} />
        </FilterItem>
        <FilterItem label="Plano">
          <Select aria-label="Plano" placeholder={plans.placeholder} disabled={plans.isError} value={f.values.plan} onChange={(e) => f.set({ plan: e.target.value })} options={plans.options} />
        </FilterItem>
        <FilterItem label="Ciclo" width={130}>
          <Select aria-label="Ciclo" placeholder="Todos" value={f.values.cycle} onChange={(e) => f.set({ cycle: e.target.value })} options={CYCLE_OPTIONS} />
        </FilterItem>
        <FilterItem label="Forma">
          <Select aria-label="Forma de pagamento" placeholder="Todas" value={f.values.billingType} onChange={(e) => f.set({ billingType: e.target.value })} options={BILLING_TYPE_OPTIONS} />
        </FilterItem>
        <Checkbox label="Com mudança agendada" checked={f.values.scheduled === '1'} onCheckedChange={(checked) => f.set({ scheduled: (checked === true) ? '1' : null })} />
        <Checkbox label="Cortesia" checked={f.values.complimentary === '1'} onCheckedChange={(checked) => f.set({ complimentary: (checked === true) ? '1' : null })} />
        <FilterSearchInput inputLabel="Buscar" value={f.values.q} onCommit={(value) => f.set({ q: value })} />
        {f.hasFilters && <Button variant="link" onClick={f.clear}>Limpar filtros</Button>}
        <div className="ml-auto"><CsvButton path="/superadmin/subscriptions/export.csv" query={query} name="assinaturas" /></div>
      </Toolbar>
      <AdminTable<SubRow>
        caption="Assinaturas"
        query={q}
        filters={f}
        rowKey={(r) => r.id}
        emptyText="Nenhuma assinatura encontrada."
        columns={[
          { key: 'tenant', header: 'Escritório', render: (r) => <TenantLink tenant={r.tenant} /> },
          { key: 'plan', header: 'Plano', width: COLUMN_WIDTH.short, render: (r) => r.plan.name },
          { key: 'cycle', header: 'Ciclo', width: COLUMN_WIDTH.short, render: (r) => cycleLabel(r.cycle) },
          {
            key: 'value',
            header: 'Valor', width: COLUMN_WIDTH.money,
            align: 'right',
            render: (r) => (
              <div>
                {r.isComplimentary ? 'R$ 0,00' : money(r.value)}
                {r.isComplimentary ? <Sub>Cortesia</Sub> : r.customPrice ? <Sub>Valor negociado</Sub> : null}
              </div>
            ),
          },
          { key: 'status', header: 'Status', width: COLUMN_WIDTH.status, render: (r) => <StatusBadge kind="subscription" status={r.status} label={r.status === 'PENDING_PAYMENT' && !r.asaasSubscriptionId ? 'Cobrança pendente de emissão' : undefined} /> },
          { key: 'type', header: 'Forma de pagamento', width: COLUMN_WIDTH.short, render: (r) => billingTypeLabel(r.billingType) },
          { key: 'period', header: 'Período atual', render: (r) => (r.currentPeriodStart ? `${date(r.currentPeriodStart)} – ${date(r.currentPeriodEnd)}` : '—') },
          {
            key: 'pending',
            header: 'Mudança agendada',
            render: (r) =>
              r.pendingPlan ? <><Icon name="arrow_forward" size={14} /> {`${r.pendingPlan.code} em ${date(r.pendingChangeAt)}`}</> : r.cancelAt && r.status !== 'CANCELED' ? `Cancela em ${date(r.cancelAt)}` : '—',
          },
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
              { hidden: !perms.canClients, label: 'Abrir escritório', onClick: () => navigate(officePath(r.tenant.id)) },
              { label: 'Alterar plano', onClick: () => setAct({ s: r, a: 'plan' }), hidden: !perms.canBilling || ['CANCELED', 'PENDING_PAYMENT'].includes(r.status) || !!r.cancelAt },
              { label: 'Trocar forma de pagamento', onClick: () => setAct({ s: r, a: 'billingType' }), hidden: !perms.canBilling || r.isComplimentary || !r.asaasSubscriptionId },
              { label: 'Cancelar mudança agendada', onClick: () => setAct({ s: r, a: 'unschedule' }), hidden: !perms.canBilling || !r.pendingPlan },
              { label: 'Descartar contratação pendente', onClick: () => setAct({ s: r, a: 'abandon' }), hidden: !perms.canBilling || r.status !== 'PENDING_PAYMENT' },
              { label: r.status === 'PENDING_PAYMENT' ? 'Verificar emissão' : 'Atualizar situação', onClick: () => setAct({ s: r, a: 'sync' }), hidden: !perms.canBilling || (!r.asaasSubscriptionId && r.status !== 'PENDING_PAYMENT') },
              { label: 'Reativar', onClick: () => setAct({ s: r, a: 'reactivate' }), hidden: !perms.canBilling || !(r.status === 'CANCELED' || (r.cancelAt && r.status !== 'CANCELED')) },
              { label: 'Copiar código no provedor', onClick: () => void copyText(r.asaasSubscriptionId!, toast), hidden: !r.asaasSubscriptionId },
              { label: 'Cancelar assinatura', onClick: () => setAct({ s: r, a: 'cancel' }), hidden: !perms.canBilling || ['CANCELED', 'PENDING_PAYMENT'].includes(r.status) || !!r.cancelAt, danger: true },
            ]}
          />
        )}
      />
      {act?.a === 'plan' && (
        <ChangePlanModal endpoint={`/superadmin/subscriptions/${act.s.id}/change-plan`} current={{ tenantId: act.s.tenant.id, planCode: act.s.plan.code, cycle: act.s.cycle, customPrice: act.s.customPrice }} onClose={() => setAct(null)} onDone={refresh} />
      )}
      {act?.a === 'cancel' && <CancelSubscriptionModal endpoint={`/superadmin/subscriptions/${act.s.id}/cancel`} name={act.s.tenant.name} periodEnd={act.s.currentPeriodEnd} onClose={() => setAct(null)} onDone={refresh} />}
      {act && act.a !== 'plan' && act.a !== 'cancel' && <SubActionModal sub={act.s} action={act.a} plans={plans.options} onClose={() => setAct(null)} onDone={refresh} />}
    </>
  );
}

function SubActionModal({ sub, action, plans, onClose, onDone }: { sub: SubRow; action: Exclude<Act, 'plan' | 'cancel'>; plans: { value: string; label: string; isActive: boolean }[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [billingType, setBillingType] = useState<string>(planBillingType(sub.billingType));
  const [planCode, setPlanCode] = useState(sub.plan.code);
  const [cycle, setCycle] = useState<'MONTHLY' | 'YEARLY'>(sub.cycle);
  const base = `/superadmin/subscriptions/${sub.id}`;
  const m = useMutation({
    mutationFn: () => {
      switch (action) {
        case 'billingType':
          return api.post(`${base}/billing-type`, { billingType });
        case 'reactivate':
          return api.post(`${base}/reactivate`, sub.status === 'CANCELED' ? { planCode, cycle } : {});
        case 'sync':
          return api.post(`${base}/sync`);
        case 'unschedule':
          return api.del(`${base}/scheduled-change`);
        case 'abandon':
          return api.post(`${base}/abandon-checkout`);
      }
    },
    onMutate: () =>
      toast.loading({ billingType: 'Alterando forma de pagamento…', reactivate: 'Reativando assinatura…', sync: 'Atualizando assinatura…', unschedule: 'Cancelando mudança agendada…', abandon: 'Descartando contratação pendente…' }[action]),
    onSuccess: (r: any, _v, id) => {
      toast.success(
        { billingType: 'Forma de pagamento alterada.', reactivate: 'Assinatura reativada.', sync: r?.status === 'PENDING_PAYMENT' && !r?.asaasSubscriptionId ? 'Emissão em verificação. A mesma contratação será acompanhada.' : 'Situação atualizada.', unschedule: 'Mudança agendada cancelada.', abandon: 'Contratação descartada; o escritório voltou à situação anterior.' }[action],
        { id },
      );
      onDone();
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const titles = {
    billingType: ['Trocar forma de pagamento?', 'info'],
    reactivate: ['Reativar assinatura?', 'success'],
    sync: ['Atualizar com os dados do provedor de pagamentos?', 'info'],
    unschedule: ['Cancelar mudança agendada?', 'warning'],
    abandon: ['Descartar contratação pendente?', 'warning'],
  } as const;
  const [title, risk] = titles[action];
  return (
    <ActionModal open onClose={onClose} title={title} risk={risk} onConfirm={() => m.mutate()} loading={m.isPending}>
      <p className="m-0">
        Escritório <strong>{sub.tenant.name}</strong> · plano {sub.plan.name}
      </p>
      {action === 'billingType' && (
        <>
          <Field label="Forma de pagamento" required>
            <Select aria-label="Forma de pagamento" value={billingType} onChange={(e) => setBillingType(e.target.value)} options={BILLING_TYPE_OPTIONS} />
          </Field>
          <p className="muted m-0">A nova forma vale para as cobranças em aberto e as próximas.</p>
        </>
      )}
      {action === 'reactivate' && sub.status === 'CANCELED' && (
        <div className="grid-2">
          <Field label="Plano">
            <Select aria-label="Plano" value={planCode} onChange={(e) => setPlanCode(e.target.value)} options={plans.filter((p) => p.isActive)} />
          </Field>
          <Field label="Ciclo">
            <RadioGroup value={cycle} onChange={setCycle} options={CYCLE_OPTIONS as { value: 'MONTHLY' | 'YEARLY'; label: string }[]} />
          </Field>
        </div>
      )}
      {action === 'abandon' && (
        <p className="m-0">
          A recorrência e as faturas em aberto no provedor serão canceladas, e o escritório volta à situação anterior ao checkout (teste ou plano atual). Use quando o cliente desistir ou a contratação travar.
        </p>
      )}
      {action === 'reactivate' && sub.status !== 'CANCELED' && <p className="m-0">O cancelamento agendado será desfeito e a assinatura continua ativa.</p>}
    </ActionModal>
  );
}
