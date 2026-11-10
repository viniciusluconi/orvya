import { Tooltip, COLUMN_WIDTH } from '@orvya/ui';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Button, Checkbox, PageHeader, Toolbar, type Column } from '@orvya/ui';
import { api } from '@/lib/api';
import { date } from '@/lib/format';
import { AdminTable, apiQuery, StatusBadge, useQueryFilters, useSaPerms, type AdminPage } from '../ui';
import { fmtLimit, LimitsModal, type LimitKey, type Limits } from '../components/shared';
import { MultiFilter } from '../components/MultiFilter';
import { usePlanOptions } from '../components/tenant';

interface LimitRow {
  tenant: { id: string; name: string };
  plan: { code: string } | null;
  usage: Limits & {suspendedMonitorings?:number};
  limits: Limits;
  pct: Limits;
  maxPct: number;
  custom: Record<string, { value: number; expiresAt?: string | null }> | null;
  customExpiresAt: string | null;
}

const DEFAULTS = { over80: '', over100: '', custom: '', customExpiring: '', plan: '' };

function Cell({ r, k }: { r: LimitRow; k: LimitKey }) {
  const p = Number(r.pct?.[k] ?? (r.limits[k] ? (Number(r.usage[k]) / Number(r.limits[k])) * 100 : 0));
  const tone = p >= 100 ? 'text-destructive font-semibold' : p >= 80 ? 'text-[var(--color-amber-700)] dark:text-[var(--color-amber-300)]' : '';
  const isCustom = !!r.custom?.[k];
  return (
    <Tooltip content={`${Math.round(p)}%${isCustom ? ' · exceção concedida' : ''}`}><span
      className={tone}
      style={{ padding: '0 var(--space-2)', whiteSpace: 'nowrap', fontWeight: isCustom ? 600 : undefined }}
    >
      {fmtLimit(k, r.usage[k])}/{fmtLimit(k, r.limits[k])}
    </span></Tooltip>
  );
}

export default function LimitsPage() {
  const f = useQueryFilters(DEFAULTS);
  const perms = useSaPerms();
  const plans = usePlanOptions();
  const [adjust, setAdjust] = useState<LimitRow | null>(null);
  const query = useMemo(() => apiQuery({ ...f.values }), [f.values]);
  const q = useQuery({ queryKey: ['sa', 'limits', query], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<AdminPage<LimitRow>>('/superadmin/limits', query, { signal }), placeholderData: keepPreviousData });
  const cols: Column<LimitRow>[] = [
    { key: 'tenant', header: 'Escritório', render: (r) => <Link to={`/superadmin/tenants/${r.tenant.id}/limits`}>{r.tenant.name}</Link> },
    { key: 'plan', header: 'Plano', width: COLUMN_WIDTH.short, render: (r) => r.plan?.code ?? '—' },
    { key: 'maxUsers', header: 'Usuários', width: COLUMN_WIDTH.number, render: (r) => <Cell r={r} k="maxUsers" /> },
    { key: 'storageBytes', header: 'Armazenamento', width: COLUMN_WIDTH.number, render: (r) => <Cell r={r} k="storageBytes" /> },
    { key: 'monitoredLawsuits', header: 'Monitorados', width: COLUMN_WIDTH.number, render: (r) => <Cell r={r} k="monitoredLawsuits" /> },
    {key:'suspended',header:'Suspensos', width: COLUMN_WIDTH.number,render:r=>r.usage.suspendedMonitorings??0},
    {key:'available',header:'Vagas', width: COLUMN_WIDTH.number,render:r=>Math.max(0,r.limits.monitoredLawsuits-r.usage.monitoredLawsuits)},
    { key: 'publicationNames', header: 'Nomes de publicação', render: (r) => <Cell r={r} k="publicationNames" /> },
    { key: 'custom', header: 'Exceção', render: (r) => (r.custom && Object.keys(r.custom).length ? <StatusBadge status="TRIAL" label={`Exceção${r.customExpiresAt ? ` até ${date(r.customExpiresAt).slice(0, 5)}` : ''}`} /> : '—') },
  ];
  return (
    <>
      <PageHeader title="Uso e limites" subtitle="Compare o uso de cada escritório com os limites do plano e conceda exceções quando necessário." />
      <Toolbar>
        <Checkbox label="Acima de 80% em algum limite" checked={f.values.over80 === '1'} onCheckedChange={(checked) => f.set({ over80: (checked === true) ? '1' : null })} />
        <Checkbox label="Acima do limite" checked={f.values.over100 === '1'} onCheckedChange={(checked) => f.set({ over100: (checked === true) ? '1' : null })} />
        <Checkbox label="Com exceções concedidas" checked={f.values.custom === '1'} onCheckedChange={(checked) => f.set({ custom: (checked === true) ? '1' : null })} />
        <Checkbox label="Exceção vence em 7 dias" checked={f.values.customExpiring === '1'} onCheckedChange={(checked) => f.set({ customExpiring: (checked === true) ? '1' : null })} />
        <MultiFilter label="Plano" value={f.values.plan} onChange={(v) => f.set({ plan: v })} options={plans.options} />
        {f.hasFilters && (
          <Button variant="link" onClick={f.clear}>
            Limpar filtros
          </Button>
        )}
      </Toolbar>
      <AdminTable
        caption="Uso e limites dos escritórios"
        query={q}
        columns={cols}
        rowKey={(r) => r.tenant.id}
        filters={f}
        emptyText="Nenhum escritório encontrado."
        actions={(r) =>
          perms.canBilling && perms.canClients ? (
            <Button variant="link" size="sm" onClick={() => setAdjust(r)}>
              Ajustar limites
            </Button>
          ) : null
        }
      />
      {adjust && <LimitsModal tenant={adjust.tenant} custom={adjust.custom} onClose={() => setAdjust(null)} />}
    </>
  );
}
