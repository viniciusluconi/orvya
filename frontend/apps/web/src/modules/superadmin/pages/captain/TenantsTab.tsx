import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Card,
  DateInput,
  Field,
  FormStack,
  Modal,
  Select,
  Skeleton,
  Switch,
  Table,
  TextInput,
  useToast,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { addDaysIso, date, money } from '@/lib/format';
import { TenantLink, useSaPerms } from '../../ui';
import { POLICY_KEY, type OfficePolicyView } from './types';

type PlanRow = OfficePolicyView['plans'][number];

interface OfficeRow {
  tenantId: string;
  name: string;
  plan: string | null;
  members: 'ALL' | 'ADMINS' | null;
  monthlyActionLimit: number | null;
  actions: number;
  includedActions: number;
  documents: number;
  assistants: number;
  extraActions: number;
  extraCents: number;
  invoice: { id: string; status: string; value: number; dueDate: string | null } | null;
  canInvoice: boolean;
}

interface OfficesView {
  month: string;
  closed: boolean;
  extraActionCents: number;
  offices: OfficeRow[];
}

const thisMonth = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 7);
const monthLabel = (m: string) =>
  new Date(`${m}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
const lastMonths = (n: number) => {
  const [y, m] = thisMonth().split('-').map(Number) as [number, number];
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(y, m - 1 - i, 15);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
};

/**
 * Super Admin › Captain › App dos escritórios: o Captain em cada plano, com a franquia de respostas por mês, e o
 * consumo do mês por escritório, com a cobrança das respostas além da franquia.
 */
export function TenantsTab() {
  return (
    <div className="grid gap-4">
      <PlansCard />
      <OfficesCard />
    </div>
  );
}

function PlansCard() {
  const toast = useToast();
  const qc = useQueryClient();
  const { canWrite } = useSaPerms();
  const q = useQuery({
    queryKey: POLICY_KEY,
    queryFn: ({ signal }) =>
      api.get<{ policy: OfficePolicyView }>('/superadmin/captain/offices/policy', undefined, { signal }),
  });
  const [draft, setDraft] = useState<OfficePolicyView | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (q.data) setDraft(q.data.policy);
  }, [q.data]);

  if (q.isLoading) return <Skeleton height={180} />;
  if (q.isError || !draft)
    return (
      <ErrorCard
        title="Não foi possível carregar o Captain nos planos."
        error={q.error}
        onRetry={() => void q.refetch()}
      />
    );
  const setPlan = (id: string, patch: Partial<PlanRow>) =>
    setDraft((d) => (d ? { ...d, plans: d.plans.map((p) => (p.id === id ? { ...p, ...patch } : p)) } : d));

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.put<{ policy: OfficePolicyView }>('/superadmin/captain/offices/policy', {
        plans: draft.plans.map((p) => ({
          id: p.id,
          enabled: p.enabled,
          includedActions: p.includedActions,
          documents: p.documents,
          assistants: p.assistants,
        })),
      });
      qc.setQueryData(POLICY_KEY, r);
      void qc.invalidateQueries({ queryKey: ['sa', 'captain', 'offices', 'list'] });
      toast.success('Captain nos planos salvo.');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card
      title="Captain nos planos"
      action={
        canWrite && (
          <Button loading={saving} onClick={() => void save()}>
            Salvar
          </Button>
        )
      }
      flush
    >
      <Table
        rows={draft.plans}
        rowKey={(p) => p.id}
        columns={[
          {
            key: 'name',
            header: 'Plano',
            render: (p) => (
              <span>
                {p.name}
                {!p.isActive && (
                  <Badge tone="neutral" className="ml-2">
                    Inativo
                  </Badge>
                )}
              </span>
            ),
          },
          {
            key: 'enabled',
            header: 'Captain no plano',
            render: (p) => (
              <Switch
                checked={p.enabled}
                disabled={!canWrite}
                onChange={(v) => setPlan(p.id, { enabled: v })}
                label={p.enabled ? 'Incluído' : 'Fora'}
              />
            ),
          },
          {
            key: 'included',
            header: 'Respostas incluídas por mês',
            render: (p) => (
              <TextInput
                aria-label={`Respostas incluídas no plano ${p.name}`}
                inputMode="numeric"
                className="max-w-32"
                disabled={!canWrite || !p.enabled}
                value={String(p.includedActions)}
                onChange={(e) =>
                  setPlan(p.id, { includedActions: Number(e.target.value.replace(/\D/g, '') || 0) })
                }
              />
            ),
          },
          {
            key: 'documents',
            header: 'Documentos na base',
            render: (p) => (
              <TextInput
                aria-label={`Documentos da base no plano ${p.name}`}
                inputMode="numeric"
                className="max-w-32"
                disabled={!canWrite || !p.enabled}
                value={String(p.documents)}
                onChange={(e) => setPlan(p.id, { documents: Number(e.target.value.replace(/\D/g, '') || 0) })}
              />
            ),
          },
          {
            key: 'assistants',
            header: 'Assistentes',
            render: (p) => (
              <TextInput
                aria-label={`Assistentes no plano ${p.name}`}
                inputMode="numeric"
                className="max-w-32"
                disabled={!canWrite || !p.enabled}
                value={String(p.assistants)}
                onChange={(e) =>
                  setPlan(p.id, { assistants: Number(e.target.value.replace(/\D/g, '') || 0) })
                }
              />
            ),
          },
        ]}
      />
      <p className="px-4 py-3 text-xs text-muted-foreground">
        Planos sem número próprio usam os padrões de Configurações.
      </p>
    </Card>
  );
}

function OfficesCard() {
  const { canBilling } = useSaPerms();
  const [month, setMonth] = useState(thisMonth());
  const [charging, setCharging] = useState<OfficeRow | null>(null);
  const q = useQuery({
    queryKey: ['sa', 'captain', 'offices', 'list', month],
    queryFn: ({ signal }) =>
      api.get<OfficesView>(`/superadmin/captain/offices?month=${month}`, undefined, { signal }),
  });
  const d = q.data;
  return (
    <Card
      title="Consumo por escritório"
      action={
        <Select
          aria-label="Mês"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          options={lastMonths(12).map((m) => ({ value: m, label: monthLabel(m) }))}
        />
      }
      flush
    >
      {q.isLoading && (
        <div className="p-4">
          <Skeleton height={36} count={4} />
        </div>
      )}
      {q.isError && (
        <div className="p-4">
          <ErrorCard
            title="Não foi possível carregar os escritórios."
            error={q.error}
            onRetry={() => void q.refetch()}
          />
        </div>
      )}
      {d && (
        <>
          <p className="border-b px-4 py-3 text-sm text-muted-foreground">
            {d.closed
              ? 'Mês fechado.'
              : 'Mês em andamento: a cobrança das respostas extras abre quando o mês fechar.'}
          </p>
          {d.offices.length ? (
            <Table
              rows={d.offices}
              rowKey={(r) => r.tenantId}
              columns={[
                {
                  key: 'name',
                  header: 'Escritório',
                  render: (r) => (
                    <span>
                      <TenantLink tenant={{ id: r.tenantId, name: r.name }} />
                      {r.plan && <span className="block text-xs text-muted-foreground">{r.plan}</span>}
                    </span>
                  ),
                },
                {
                  key: 'who',
                  header: 'Quem usa',
                  render: (r) =>
                    r.members === 'ADMINS' ? (
                      'Só administradores'
                    ) : r.members === 'ALL' ? (
                      'Toda a equipe'
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    ),
                },
                {
                  key: 'actions',
                  header: 'Respostas / franquia',
                  align: 'right',
                  render: (r) =>
                    `${r.actions.toLocaleString('pt-BR')} / ${r.includedActions.toLocaleString('pt-BR')}`,
                },
                {
                  key: 'limit',
                  header: 'Teto do escritório',
                  align: 'right',
                  render: (r) =>
                    r.monthlyActionLimit === null ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      r.monthlyActionLimit.toLocaleString('pt-BR')
                    ),
                },
                {
                  key: 'extra',
                  header: 'Extras',
                  align: 'right',
                  render: (r) =>
                    r.extraActions ? (
                      <span>
                        {r.extraActions}
                        <span className="block text-xs text-muted-foreground">
                          {money(r.extraCents / 100)}
                        </span>
                      </span>
                    ) : (
                      '—'
                    ),
                },
                {
                  key: 'invoice',
                  header: 'Fatura',
                  render: (r) =>
                    r.invoice ? (
                      <span>
                        {money(r.invoice.value)}
                        <span className="block text-xs text-muted-foreground">
                          {r.invoice.status}
                          {r.invoice.dueDate ? ` · vence ${date(r.invoice.dueDate)}` : ''}
                        </span>
                      </span>
                    ) : r.canInvoice && canBilling ? (
                      <Button size="sm" variant="outline" onClick={() => setCharging(r)}>
                        Emitir cobrança
                      </Button>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    ),
                },
              ]}
            />
          ) : (
            <p className="p-4 text-sm text-muted-foreground">
              Nenhum escritório usou o Captain em {monthLabel(month)}.
            </p>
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
  const [dueDate, setDueDate] = useState<string | null>(
    addDaysIso(new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }), 5),
  );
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
      title="Emitir cobrança do Captain"
      footer={
        <>
          <Button variant="cancel" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={busy} disabled={!dueDate} onClick={() => void submit()}>
            Emitir
          </Button>
        </>
      }
    >
      <FormStack>
        <p className="m-0 text-sm">
          {row.name}: {row.extraActions} respostas além da franquia em {monthLabel(month)}, total de{' '}
          <b>{money(row.extraCents / 100)}</b>.
        </p>
        <Field label="Vencimento" htmlFor="captain-invoice-due">
          <DateInput id="captain-invoice-due" value={dueDate} onChange={setDueDate} />
        </Field>
        <Field label="Forma de pagamento" htmlFor="captain-invoice-type">
          <Select
            id="captain-invoice-type"
            value={billingType}
            onChange={(e) => setBillingType(e.target.value)}
            options={[
              { value: 'PIX', label: 'PIX' },
              { value: 'BOLETO', label: 'Boleto' },
              { value: 'CREDIT_CARD', label: 'Cartão de crédito' },
            ]}
          />
        </Field>
      </FormStack>
    </Modal>
  );
}
