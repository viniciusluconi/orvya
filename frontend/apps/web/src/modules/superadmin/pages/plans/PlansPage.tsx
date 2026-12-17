import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button, Icon, PageHeader, Tabs } from '@orvya/ui';
import { AddButton } from '@/components/AddButton';
import { api } from '@/lib/api';
import { useSaPerms, type AdminPage } from '../../ui';
import type { PlanAdmin } from '../../billing/shared';
import { useUrlTab } from '../../kit';
import { PlansTab } from './PlansTab';
import { CouponsTab } from './CouponsTab';
import { AddonsTab } from './AddonsTab';
import { PartnersTab } from './PartnersTab';
import { FunctionsTab } from './PlanFunctions';
import { PlanFormDrawer } from './PlanFormDrawer';
import { siteUrl } from '@/lib/siteLinks';

const TABS = ['plans', 'functions', 'coupons', 'addons', 'partners'] as const;
type Tab = (typeof TABS)[number];

/** Planos, as funções de cada plano, cupons, adicionais e convênios: a oferta comercial do Orvya num só lugar. */
export default function PlansPage() {
  const perms = useSaPerms();
  const [tab, setTab] = useUrlTab<Tab>(TABS, 'plans', ['q', 'active', 'public', 'new', 'edit']);
  const [params, setParams] = useSearchParams();
  const [preview, setPreview] = useState(false);
  const editing = params.get('edit');
  const setEditing = (id: string | null) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (id) next.set('edit', id);
        else {
          next.delete('edit');
          next.delete('reprice');
        }
        return next;
      },
      { replace: true },
    );
  const plans = useQuery({
    queryKey: ['sa', 'plans', 'list', {}],
    queryFn: ({ signal }) => api.get<PlanAdmin[]>('/superadmin/plans', {}, { signal }),
  });
  const coupons = useQuery({
    queryKey: ['sa', 'coupons', 'list', { pageSize: '100' }],
    queryFn: ({ signal }) =>
      api.get<AdminPage<{ id: string; available: boolean }>>(
        '/superadmin/coupons',
        { pageSize: '100' },
        { signal },
      ),
  });
  const list = plans.data ?? [];
  return (
    <>
      <PageHeader
        title="Planos"
        actions={
          <>
            {perms.canBilling && tab !== 'coupons' && tab !== 'functions' && tab !== 'partners' && (
              <AddButton label="Adicionar plano" onClick={() => setEditing('new')} />
            )}
            {perms.canWrite && tab === 'partners' && (
              <AddButton
                label="Adicionar convênio"
                onClick={() =>
                  setParams(
                    (previous) => {
                      const next = new URLSearchParams(previous);
                      next.set('new', 'partner');
                      return next;
                    },
                    { replace: true },
                  )
                }
              />
            )}
            {perms.canBilling && tab === 'coupons' && (
              <AddButton
                label="Adicionar cupom"
                onClick={() =>
                  setParams(
                    (previous) => {
                      const next = new URLSearchParams(previous);
                      next.set('new', 'coupon');
                      return next;
                    },
                    { replace: true },
                  )
                }
              />
            )}
            {/* Botões com texto não levam ícone; a ação principal é o `AddButton`, como nas páginas do aplicativo. */}
            {tab === 'plans' && (
              <Button variant="outline" onClick={() => setPreview(true)}>
                Ver página de planos
              </Button>
            )}
            {/* A página Planos e preços do site lê o mesmo catálogo (planos ativos e públicos, na ordem desta lista). */}
            {tab === 'plans' && (
              <Button variant="outline" asChild>
                <a href={siteUrl('/planos')} target="_blank" rel="noopener noreferrer">
                  Abrir no site
                </a>
              </Button>
            )}
          </>
        }
      />
      <Tabs<Tab>
        ariaLabel="Planos"
        className="mb-5"
        value={tab}
        onChange={setTab}
        items={[
          {
            key: 'plans',
            label: 'Planos',
            icon: <Icon name="layer-group" />,
            count: list.length || undefined,
          },
          { key: 'functions', label: 'Funções', icon: <Icon name="check-square" /> },
          { key: 'coupons', label: 'Cupons', icon: <Icon name="tag" />, count: coupons.data?.total },
          { key: 'addons', label: 'Adicionais', icon: <Icon name="box" /> },
          { key: 'partners', label: 'Convênios', icon: <Icon name="address-book" /> },
        ]}
      />
      {tab === 'plans' && (
        <PlansTab onOpen={setEditing} preview={preview} onPreviewClose={() => setPreview(false)} />
      )}
      {tab === 'functions' && <FunctionsTab />}
      {tab === 'coupons' && <CouponsTab />}
      {tab === 'addons' && <AddonsTab onOpen={setEditing} />}
      {tab === 'partners' && <PartnersTab />}
      {editing && (
        <PlanFormDrawer
          key={editing}
          planId={editing}
          onClose={() => setEditing(null)}
          onCreated={(id) => setEditing(id)}
        />
      )}
    </>
  );
}
