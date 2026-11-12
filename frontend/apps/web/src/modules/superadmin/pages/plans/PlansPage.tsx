import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button, Kpi, KpiRow, PageHeader, Tabs } from '@orvya/ui';
import { Eye, LayersIcon, PlusIcon, Tag } from '@orvya/ui/icons';
import { effectivePlanPromo } from '@orvya/shared';
import { api } from '@/lib/api';
import { useSaPerms, type AdminPage } from '../../ui';
import type { PlanAdmin } from '../../billing/shared';
import { plansPath } from '../../paths';
import { useUrlTab } from '../../kit';
import { PlansTab } from './PlansTab';
import { CouponsTab } from './CouponsTab';
import { AddonsTab } from './AddonsTab';
import { PlanFormDrawer } from './PlanFormDrawer';

const TABS = ['plans', 'coupons', 'addons'] as const;
type Tab = (typeof TABS)[number];

/** Planos, cupons e adicionais: a oferta comercial do Orvya num só lugar. */
export default function PlansPage() {
  const perms = useSaPerms();
  const [tab, setTab] = useUrlTab<Tab>(TABS, 'plans', ['q', 'active', 'public', 'new', 'edit']);
  const [params, setParams] = useSearchParams();
  const [preview, setPreview] = useState(false);
  const editing = params.get('edit');
  const setEditing = (id: string | null) => setParams((previous) => {
    const next = new URLSearchParams(previous);
    if (id) next.set('edit', id); else { next.delete('edit'); next.delete('reprice'); }
    return next;
  }, { replace: true });
  const plans = useQuery({ queryKey: ['sa', 'plans', 'list', {}], queryFn: ({ signal }) => api.get<PlanAdmin[]>('/superadmin/plans', {}, { signal }) });
  const coupons = useQuery({ queryKey: ['sa', 'coupons', 'list', { pageSize: '100' }], queryFn: ({ signal }) => api.get<AdminPage<{ id: string; available: boolean }>>('/superadmin/coupons', { pageSize: '100' }, { signal }) });
  const list = plans.data ?? [];
  const selling = list.filter((p) => p.isActive && p.isPublic);
  const subscribers = list.reduce((sum, p) => sum + p.subscribers, 0);
  const promo = list.filter((p) => p.isActive && p.prices.some((price) => effectivePlanPromo(price) !== null));
  const activeCoupons = (coupons.data?.data ?? []).filter((c) => c.available).length;
  return (
    <>
      <PageHeader
        title="Planos"
        actions={<>
          {tab === 'plans' && <Button variant="outline" icon={<Eye />} onClick={() => setPreview(true)}>Ver página de planos</Button>}
          {perms.canBilling && tab !== 'coupons' && <Button icon={<PlusIcon />} onClick={() => setEditing('new')}>Novo plano</Button>}
          {perms.canBilling && tab === 'coupons' && <Button icon={<PlusIcon />} onClick={() => setParams((previous) => { const next = new URLSearchParams(previous); next.set('new', 'coupon'); return next; }, { replace: true })}>Novo cupom</Button>}
        </>}
      />
      <KpiRow label="Indicadores" className="mb-6">
        <Kpi label="Planos à venda" loading={plans.isLoading} value={selling.length} hint={`${list.filter((p) => p.isActive && !p.isPublic).length} interno(s) · ${list.filter((p) => !p.isActive).length} arquivado(s)`} to={plansPath('plans', { active: 'true', public: 'true' })} />
        <Kpi label="Escritórios assinantes" loading={plans.isLoading} value={subscribers.toLocaleString('pt-BR')} hint="assinaturas ativas em todos os planos" tone="accent" />
        <Kpi label="Promoções vigentes" loading={plans.isLoading} value={promo.length} hint={promo.length ? promo.map((p) => p.name).slice(0, 3).join(', ') : 'nenhum plano com preço promocional'} />
        <Kpi label="Cupons disponíveis" loading={coupons.isLoading} value={coupons.isError ? '—' : activeCoupons} hint={`${coupons.data?.total ?? 0} cadastrado(s)`} to={plansPath('coupons')} />
      </KpiRow>
      <Tabs<Tab>
        ariaLabel="Planos"
        className="mb-5"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'plans', label: 'Planos', icon: <LayersIcon />, count: list.length || undefined },
          { key: 'coupons', label: 'Cupons', icon: <Tag />, count: coupons.data?.total },
          { key: 'addons', label: 'Adicionais' },
        ]}
      />
      {tab === 'plans' && <PlansTab onOpen={setEditing} preview={preview} onPreviewClose={() => setPreview(false)} />}
      {tab === 'coupons' && <CouponsTab />}
      {tab === 'addons' && <AddonsTab onOpen={setEditing} />}
      {editing && <PlanFormDrawer key={editing} planId={editing} onClose={() => setEditing(null)} onCreated={(id) => setEditing(id)} />}
    </>
  );
}
