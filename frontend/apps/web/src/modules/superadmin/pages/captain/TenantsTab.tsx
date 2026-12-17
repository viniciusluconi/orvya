import { useEffect, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Card,
  Select,
  Skeleton,
  Switch,
  Table,
  TextInput,
  useToast,
  COLUMN_WIDTH,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { money } from '@/lib/format';
import { formatCredits } from '@/modules/captain/api';
import { TenantLink, useSaPerms } from '../../ui';
import { POLICY_KEY, ROUTE_LABEL, type OfficePolicyView, type RouteName } from './types';

type PlanRow = OfficePolicyView['plans'][number];

interface OfficeRow {
  tenantId: string;
  name: string;
  plan: string | null;
  members: 'ALL' | 'ADMINS' | null;
  monthlyCreditLimit: number | null;
  actions: number;
  credits: number;
  totalCredits: number;
  costUsd: number;
  costBrl: number;
}

interface RouteSpend {
  route: RouteName;
  answers: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  costBrl: number;
  credits: number;
}

interface OfficesView {
  month: string;
  usdBrl: number;
  offices: OfficeRow[];
  routes: RouteSpend[];
}

const usd = (v: number) =>
  v.toLocaleString('pt-BR', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 });
const tokens = (n: number) =>
  n >= 1_000_000
    ? `${(n / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`
    : n >= 1000
      ? `${(n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`
      : String(n);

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
 * Super Admin › Assistente › App dos escritórios: o Assistente em cada plano, com os créditos por mês, o gasto do mês por rota
 * de modelo e os créditos de cada escritório. Acabados os créditos, o Assistente para: não há resposta extra a cobrar.
 */
export function TenantsTab() {
  const [month, setMonth] = useState(thisMonth());
  const q = useQuery({
    queryKey: ['sa', 'captain', 'offices', 'list', month],
    queryFn: ({ signal }) =>
      api.get<OfficesView>(`/superadmin/captain/offices?month=${month}`, undefined, { signal }),
  });
  const picker = (
    <Select
      aria-label="Mês"
      value={month}
      onChange={(e) => setMonth(e.target.value)}
      options={lastMonths(12).map((m) => ({ value: m, label: monthLabel(m) }))}
    />
  );
  return (
    <div className="grid gap-4">
      <PlansCard />
      <RoutesCard q={q} picker={picker} />
      <OfficesCard q={q} month={month} />
    </div>
  );
}

type OfficesQuery = UseQueryResult<OfficesView>;

/** Gasto do mês por rota, em todos os escritórios: respostas, tokens, custo real e créditos cobrados. */
function RoutesCard({ q, picker }: { q: OfficesQuery; picker: ReactNode }) {
  const d = q.data;
  return (
    <Card title="Gasto por rota" action={picker} flush>
      {q.isLoading && (
        <div className="p-4">
          <Skeleton height={36} count={3} />
        </div>
      )}
      {d && (
        <>
          <Table
            caption="Rotas do mês"
            rows={d.routes}
            rowKey={(r) => r.route}
            columns={[
              { key: 'route', header: 'Rota', render: (r) => ROUTE_LABEL[r.route] },
              {
                key: 'answers',
                header: 'Respostas',
                width: COLUMN_WIDTH.number,
                align: 'right',
                render: (r) => (
                  <span>
                    {r.answers.toLocaleString('pt-BR')}
                    {r.failed > 0 && (
                      <span className="block text-xs text-muted-foreground">{r.failed} com falha</span>
                    )}
                  </span>
                ),
              },
              {
                key: 'tokens',
                header: 'Tokens (entrada / saída)',
                align: 'right',
                render: (r) => `${tokens(r.inputTokens)} / ${tokens(r.outputTokens)}`,
              },
              {
                key: 'cost',
                header: 'Custo real',
                width: COLUMN_WIDTH.money,
                align: 'right',
                render: (r) => (
                  <span>
                    {money(r.costBrl)}
                    <span className="block text-xs text-muted-foreground">{usd(r.costUsd)}</span>
                  </span>
                ),
              },
              {
                key: 'credits',
                header: 'Créditos',
                width: COLUMN_WIDTH.number,
                align: 'right',
                render: (r) => formatCredits(r.credits),
              },
            ]}
          />
          <p className="px-4 py-3 text-xs text-muted-foreground">
            Custo em reais pelo câmbio de Configurações (US$ 1 = {money(d.usdBrl)}). A Reserva só responde
            quando a rota Forte falha.
          </p>
        </>
      )}
    </Card>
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
        title="Não foi possível carregar o Assistente nos planos."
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
          credits: p.credits,
          documents: p.documents,
          assistants: p.assistants,
        })),
      });
      qc.setQueryData(POLICY_KEY, r);
      void qc.invalidateQueries({ queryKey: ['sa', 'captain', 'offices', 'list'] });
      toast.success('Assistente nos planos salvo.');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card
      title="Assistente nos planos"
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
            header: 'Assistente no plano',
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
            key: 'credits',
            header: 'Créditos por mês',
            render: (p) => (
              <TextInput
                aria-label={`Créditos por mês no plano ${p.name}`}
                inputMode="numeric"
                className="max-w-32"
                disabled={!canWrite || !p.enabled}
                value={String(p.credits)}
                onChange={(e) => setPlan(p.id, { credits: Number(e.target.value.replace(/\D/g, '') || 0) })}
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

function OfficesCard({ q, month }: { q: OfficesQuery; month: string }) {
  const d = q.data;
  return (
    <Card title="Créditos por escritório" meta={monthLabel(month)} flush>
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
      {d &&
        (d.offices.length ? (
          <Table
            caption="Créditos por escritório"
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
                width: COLUMN_WIDTH.person,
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
                key: 'credits',
                header: 'Créditos usados',
                width: COLUMN_WIDTH.number,
                align: 'right',
                render: (r) => (
                  <span className={r.credits >= r.totalCredits ? 'text-danger' : undefined}>
                    {formatCredits(r.credits)} / {formatCredits(r.totalCredits)}
                    {r.monthlyCreditLimit !== null && (
                      <span className="block text-xs text-muted-foreground">com o teto do escritório</span>
                    )}
                  </span>
                ),
              },
              {
                key: 'actions',
                header: 'Respostas',
                width: COLUMN_WIDTH.number,
                align: 'right',
                render: (r) => r.actions.toLocaleString('pt-BR'),
              },
              {
                key: 'cost',
                header: 'Custo real',
                width: COLUMN_WIDTH.money,
                align: 'right',
                render: (r) => (
                  <span>
                    {money(r.costBrl)}
                    <span className="block text-xs text-muted-foreground">{usd(r.costUsd)}</span>
                  </span>
                ),
              },
            ]}
          />
        ) : (
          <p className="p-4 text-sm text-muted-foreground">
            Nenhum escritório usou o Assistente em {monthLabel(month)}.
          </p>
        ))}
    </Card>
  );
}
