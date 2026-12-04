import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Banner, Button, Card, DateInput, Field, FormStack, Modal, MoneyInput, Select, Skeleton, Switch, Table, TextInput, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { addDaysIso, date, money } from '@/lib/format';
import { ProviderLogo } from '@/modules/captain/ProviderLogo';
import { PROVIDER_LABEL, type CaptainProvider } from '@/modules/captain/api';
import { TenantLink, useSaPerms } from '../../ui';
import { MODEL_LABEL } from './types';

/** Nomes da inteligência (effort) do modelo, do mais rápido ao mais cuidadoso. */
const EFFORT_LABEL: Record<string, string> = { low: 'Baixa (mais rápida)', medium: 'Média (padrão)', high: 'Alta', xhigh: 'Muito alta', max: 'Máxima (mais lenta)' };

interface PlanRow { id: string; code: string; name: string; isActive: boolean; enabled: boolean; includedActions: number }

interface OfficePolicyView {
  enabled: boolean;
  providers: Record<CaptainProvider, boolean>;
  model: string;
  models: string[];
  /** Inteligência (effort) do modelo do Amicus: low, medium, high, xhigh ou max. */
  effort: string;
  efforts: string[];
  extraActionCents: number;
  defaultIncludedActions: number;
  plans: PlanRow[];
  chatgptReady: boolean;
}

interface OfficeRow {
  tenantId: string;
  name: string;
  plan: string | null;
  provider: CaptainProvider | null;
  connected: boolean;
  error: boolean;
  actions: number;
  byProvider: Record<CaptainProvider, number>;
  includedActions: number;
  extraActions: number;
  extraCents: number;
  invoice: { id: string; status: string; value: number; dueDate: string | null } | null;
  canInvoice: boolean;
}

interface OfficesView { month: string; closed: boolean; providers: Record<CaptainProvider, number>; extraActionCents: number; offices: OfficeRow[] }

const POLICY_KEY = ['sa', 'captain', 'offices', 'policy'] as const;
const PROVIDERS: CaptainProvider[] = ['CAPTAIN', 'CHATGPT', 'CLAUDE'];

const thisMonth = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 7);
const monthLabel = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
const lastMonths = (n: number) => {
  const [y, m] = thisMonth().split('-').map(Number) as [number, number];
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(y, m - 1 - i, 15);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
};

/**
 * Super Admin › Amicus › App dos escritórios: a política do Amicus no app (liga, contas de IA permitidas, modelo do
 * Amicus, preço da ação extra e franquia por plano) e os escritórios do mês, com a cobrança das ações extras.
 */
export function TenantsTab() {
  return (
    <div className="grid gap-4">
      <PolicyCard />
      <OfficesCard />
    </div>
  );
}

function PolicyCard() {
  const toast = useToast();
  const qc = useQueryClient();
  const { canWrite } = useSaPerms();
  const q = useQuery({ queryKey: POLICY_KEY, queryFn: ({ signal }) => api.get<{ policy: OfficePolicyView }>('/superadmin/captain/offices/policy', undefined, { signal }) });
  const [draft, setDraft] = useState<OfficePolicyView | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (q.data) setDraft(q.data.policy);
  }, [q.data]);

  if (q.isLoading) return <Skeleton height={180} />;
  if (q.isError || !draft) return <ErrorCard title="Não foi possível carregar a política do Amicus." error={q.error} onRetry={() => void q.refetch()} />;
  const set = (patch: Partial<OfficePolicyView>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const setPlan = (id: string, patch: Partial<PlanRow>) => set({ plans: draft.plans.map((p) => (p.id === id ? { ...p, ...patch } : p)) });

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.put<{ policy: OfficePolicyView }>('/superadmin/captain/offices/policy', {
        enabled: draft.enabled,
        providers: draft.providers,
        model: draft.model,
        effort: draft.effort,
        extraActionCents: draft.extraActionCents,
        defaultIncludedActions: draft.defaultIncludedActions,
        plans: draft.plans.map((p) => ({ id: p.id, enabled: p.enabled, includedActions: p.includedActions })),
      });
      qc.setQueryData(POLICY_KEY, r);
      void qc.invalidateQueries({ queryKey: ['sa', 'captain', 'offices', 'list'] });
      toast.success('Política do Amicus salva.');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="captain-card" title="Política do Amicus no app" action={canWrite && <Button className="captain-button" loading={saving} onClick={() => void save()}>Salvar</Button>}>
      <FormStack>
        <Switch checked={draft.enabled} disabled={!canWrite} onChange={(v) => set({ enabled: v })} label="Amicus ligado no app dos escritórios" />
        <div>
          <p className="mb-2 text-sm font-medium">Contas de IA que os escritórios podem usar</p>
          <div className="flex flex-wrap gap-4">
            {PROVIDERS.map((p) => (
              <span key={p} className="inline-flex items-center gap-2">
                <ProviderLogo provider={p} size={18} />
                <Switch checked={draft.providers[p]} disabled={!canWrite} onChange={(v) => set({ providers: { ...draft.providers, [p]: v } })} label={PROVIDER_LABEL[p]} />
              </span>
            ))}
          </div>
          {draft.providers.CHATGPT && !draft.chatgptReady && (
            <Banner tone="info" className="mt-3">O "Continuar com ChatGPT" fica como "aguardando aprovação" até o client ID da OpenAI ser configurado (CAPTAIN_CHATGPT_CLIENT_ID).</Banner>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Modelo do Amicus" htmlFor="captain-office-model" hint="O modelo da Anthropic que responde quando o escritório usa o Amicus.">
            <Select id="captain-office-model" disabled={!canWrite} value={draft.model} onChange={(e) => set({ model: e.target.value })} options={draft.models.map((m) => ({ value: m, label: MODEL_LABEL[m] ?? m }))} />
          </Field>
          <Field label="Inteligência do Amicus" htmlFor="captain-office-effort" hint="Quanto o modelo raciocina antes de responder: mais inteligência, respostas mais cuidadosas, mais lentas e mais caras.">
            <Select id="captain-office-effort" disabled={!canWrite} value={draft.effort} onChange={(e) => set({ effort: e.target.value })} options={draft.efforts.map((e) => ({ value: e, label: EFFORT_LABEL[e] ?? e }))} />
          </Field>
          <Field label="Preço da ação extra" htmlFor="captain-office-extra" hint="Zero: o Amicus para quando a franquia acaba.">
            <MoneyInput id="captain-office-extra" disabled={!canWrite} value={(draft.extraActionCents / 100).toFixed(2)} onChange={(v) => set({ extraActionCents: Math.round(Number(v ?? 0) * 100) })} />
          </Field>
          <Field label="Franquia padrão por mês" htmlFor="captain-office-default" hint="Para os planos sem franquia própria.">
            <TextInput id="captain-office-default" inputMode="numeric" disabled={!canWrite} value={String(draft.defaultIncludedActions)} onChange={(e) => set({ defaultIncludedActions: Number(e.target.value.replace(/\D/g, '') || 0) })} />
          </Field>
        </div>
      </FormStack>
      <div className="mt-4">
        <Table
          rows={draft.plans}
          rowKey={(p) => p.id}
          columns={[
            { key: 'name', header: 'Plano', render: (p) => <span>{p.name}{!p.isActive && <Badge tone="neutral" className="ml-2">Inativo</Badge>}</span> },
            { key: 'enabled', header: 'Amicus no plano', render: (p) => <Switch checked={p.enabled} disabled={!canWrite} onChange={(v) => setPlan(p.id, { enabled: v })} label={p.enabled ? 'Incluído' : 'Fora'} /> },
            {
              key: 'included',
              header: 'Ações do Amicus incluídas por mês',
              render: (p) => (
                <TextInput aria-label={`Ações incluídas no plano ${p.name}`} inputMode="numeric" className="max-w-32" disabled={!canWrite || !p.enabled} value={String(p.includedActions)} onChange={(e) => setPlan(p.id, { includedActions: Number(e.target.value.replace(/\D/g, '') || 0) })} />
              ),
            },
          ]}
        />
        <p className="mt-2 text-xs text-muted-foreground">A franquia vale só para o Amicus. O ChatGPT e o Claude usam a conta do próprio escritório e não entram na fatura do Orvya.</p>
      </div>
    </Card>
  );
}

function OfficesCard() {
  const { canBilling } = useSaPerms();
  const [month, setMonth] = useState(thisMonth());
  const [charging, setCharging] = useState<OfficeRow | null>(null);
  const q = useQuery({
    queryKey: ['sa', 'captain', 'offices', 'list', month],
    queryFn: ({ signal }) => api.get<OfficesView>(`/superadmin/captain/offices?month=${month}`, undefined, { signal }),
  });
  const d = q.data;
  return (
    <Card
      title="Escritórios"
      action={
        <Select aria-label="Mês" value={month} onChange={(e) => setMonth(e.target.value)} options={lastMonths(12).map((m) => ({ value: m, label: monthLabel(m) }))} />
      }
      flush
    >
      {q.isLoading && <div className="p-4"><Skeleton height={36} count={4} /></div>}
      {q.isError && <div className="p-4"><ErrorCard title="Não foi possível carregar os escritórios." error={q.error} onRetry={() => void q.refetch()} /></div>}
      {d && (
        <>
          <div className="flex flex-wrap gap-4 border-b px-4 py-3 text-sm">
            {PROVIDERS.map((p) => (
              <span key={p} className="inline-flex items-center gap-2"><ProviderLogo provider={p} size={16} /> {PROVIDER_LABEL[p]}: <b>{d.providers[p]}</b></span>
            ))}
            <span className="text-muted-foreground">{d.closed ? 'Mês fechado' : 'Mês em andamento: a cobrança das extras abre quando o mês fechar.'}</span>
          </div>
          {d.offices.length ? (
            <Table
              rows={d.offices}
              rowKey={(r) => r.tenantId}
              columns={[
                { key: 'name', header: 'Escritório', render: (r) => <span><TenantLink tenant={{ id: r.tenantId, name: r.name }} />{r.plan && <span className="block text-xs text-muted-foreground">{r.plan}</span>}</span> },
                {
                  key: 'provider',
                  header: 'Conta de IA',
                  render: (r) =>
                    r.provider ? (
                      <span className="inline-flex items-center gap-2">
                        <ProviderLogo provider={r.provider} size={16} /> {PROVIDER_LABEL[r.provider]}
                        {r.error ? <Badge tone="danger">Erro</Badge> : !r.connected ? <Badge tone="warning">Não conectada</Badge> : null}
                      </span>
                    ) : <span className="text-muted-foreground">—</span>,
                },
                { key: 'actions', header: 'Ações', align: 'right', render: (r) => <span title={`Amicus ${r.byProvider.CAPTAIN} · ChatGPT ${r.byProvider.CHATGPT} · Claude ${r.byProvider.CLAUDE}`}>{r.actions.toLocaleString('pt-BR')}</span> },
                { key: 'captain', header: 'Amicus / franquia', align: 'right', render: (r) => `${r.byProvider.CAPTAIN} / ${r.includedActions}` },
                { key: 'extra', header: 'Extras', align: 'right', render: (r) => (r.extraActions ? <span>{r.extraActions}<span className="block text-xs text-muted-foreground">{money(r.extraCents / 100)}</span></span> : '—') },
                {
                  key: 'invoice',
                  header: 'Fatura',
                  render: (r) =>
                    r.invoice ? (
                      <span>{money(r.invoice.value)}<span className="block text-xs text-muted-foreground">{r.invoice.status}{r.invoice.dueDate ? ` · vence ${date(r.invoice.dueDate)}` : ''}</span></span>
                    ) : r.canInvoice && canBilling ? (
                      <Button size="sm" variant="outline" onClick={() => setCharging(r)}>Emitir cobrança</Button>
                    ) : <span className="text-muted-foreground">—</span>,
                },
              ]}
            />
          ) : (
            <p className="p-4 text-sm text-muted-foreground">Nenhum escritório usou ou configurou o Amicus em {monthLabel(month)}.</p>
          )}
        </>
      )}
      {charging && d && <InvoiceModal row={charging} month={d.month} onClose={() => setCharging(null)} />}
    </Card>
  );
}

function InvoiceModal({ row, month, onClose }: { row: OfficeRow; month: string; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [dueDate, setDueDate] = useState<string | null>(addDaysIso(new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }), 5));
  const [billingType, setBillingType] = useState('PIX');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await api.post(`/superadmin/captain/offices/${row.tenantId}/invoice`, { month, dueDate, billingType });
      toast.success('Cobrança emitida.');
      void qc.invalidateQueries({ queryKey: ['sa', 'captain', 'offices', 'list'] });
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Emitir cobrança do Amicus"
      footer={<><Button variant="cancel" onClick={onClose}>Cancelar</Button><Button className="captain-button" loading={busy} disabled={!dueDate} onClick={() => void submit()}>Emitir</Button></>}
    >
      <FormStack>
        <p className="m-0 text-sm">
          {row.name}: {row.extraActions} ações extras do Amicus em {monthLabel(month)}, total de <b>{money(row.extraCents / 100)}</b>.
        </p>
        <Field label="Vencimento" htmlFor="captain-invoice-due">
          <DateInput id="captain-invoice-due" value={dueDate} onChange={setDueDate} />
        </Field>
        <Field label="Forma de pagamento" htmlFor="captain-invoice-type">
          <Select id="captain-invoice-type" value={billingType} onChange={(e) => setBillingType(e.target.value)} options={[{ value: 'PIX', label: 'PIX' }, { value: 'BOLETO', label: 'Boleto' }, { value: 'CREDIT_CARD', label: 'Cartão de crédito' }]} />
        </Field>
      </FormStack>
    </Modal>
  );
}
