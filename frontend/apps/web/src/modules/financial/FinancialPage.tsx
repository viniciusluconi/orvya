import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { lazy, Suspense } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Dropdown, EmptyState, Icon, PageHeader, PageLoading, Tabs, type TabSection } from '@orvya/ui';
import { useQuickAdd } from '@/app/quickAdd';
import { usePerms } from '@/lib/auth';

import { AddActionButton } from '@/components/AddButton';
const EntriesTab = lazy(() => import('./EntriesTab'));
const BillsTab = lazy(() => import('./BillsTab'));
const CashFlowTab = lazy(() => import('./CashFlowTab'));
const SettingsTab = lazy(() => import('./SettingsTab'));
const HonorariesTab = lazy(() => import('../billing/BillingPage'));

type Tab = 'entries' | 'bills' | 'honoraries' | 'cash-flow' | 'settings';
const TABS: { key: Tab; label: string; icon: ReactNode }[] = [
  { key: 'entries', label: 'Lançamentos', icon: <Icon name="exchange" /> },
  { key: 'bills', label: 'Faturas', icon: <Icon name="receipt" /> },
  { key: 'honoraries', label: 'Honorários', icon: <Icon name="money-bill" /> },
  { key: 'cash-flow', label: 'Fluxo de caixa', icon: <Icon name="chart-area" /> },
  { key: 'settings', label: 'Configurações', icon: <Icon name="cog" /> },
];

/** Menu "ADICIONAR LANÇAMENTO ▾" (Honorário | Outras Entradas | Saída | Transferência). */
export function AddEntryMenu({ label = 'Adicionar lançamento' }: { label?: string }) {
  const quickAdd = useQuickAdd();
  const billing = usePerms().feature('billing');
  return (
    <Dropdown
      align="end"
      trigger={(p) => <AddActionButton text="Adicionar" label={label} {...p} />}
      items={[
        { label: 'Honorário', hidden: !billing, onClick: () => quickAdd('HONORARY') },
        { label: 'Outras Entradas', onClick: () => quickAdd('FINANCIAL_IN') },
        { label: 'Saída', onClick: () => quickAdd('FINANCIAL_OUT') },
        { label: 'Transferência', onClick: () => quickAdd('TRANSFER') },
      ]}
    />
  );
}

/** Menu "Adicionar" da aba Honorários (Honorário | Honorário com % no êxito | Despesa), no cabeçalho da página. */
function AddBillingMenu({ expenses }: { expenses: boolean }) {
  const quickAdd = useQuickAdd();
  return (
    <Dropdown
      align="end"
      trigger={(p) => (
        <AddActionButton
          text="Adicionar"
          label={expenses ? 'Adicionar despesa' : 'Adicionar honorário'}
          {...p}
        />
      )}
      items={[
        { label: 'Honorário', onClick: () => quickAdd('HONORARY') },
        { label: 'Honorário com % no êxito', onClick: () => quickAdd('HONORARY_SUCCESS') },
        { label: 'Despesa', onClick: () => quickAdd('EXPENSE') },
      ]}
    />
  );
}

/** Financeiro: Lançamentos | Faturas | Honorários | Fluxo de caixa | Configurações. */
export default function FinancialPage() {
  const { tab: raw, billingTab } = useParams();
  const tab: Tab = TABS.some((t) => t.key === raw) ? (raw as Tab) : 'entries';
  const perms = usePerms();
  const included = (key: Tab) =>
    key === 'entries' || perms.feature(key === 'honoraries' ? 'billing' : 'financial');
  const [sp] = useSearchParams();
  // Seções de Configurações no menu da aba (abre com o ponteiro sobre ela, mesmo com a aba fechada).
  const settingsSection = tab === 'settings' ? (sp.get('section') ?? 'accounts') : null;
  const settingsSections: TabSection[] = [
    { key: 'accounts', label: 'Contas', icon: <Icon name="money-bill" /> },
    { key: 'categories', label: 'Categorias', icon: <Icon name="tag" /> },
    { key: 'cost-centers', label: 'Centros de custo', icon: <Icon name="sitemap" /> },
    {
      key: 'billing',
      label: 'Faturamento',
      icon: <Icon name="receipt" />,
      hidden: !perms.can('admin.access'),
    },
  ].map((item) => ({
    ...item,
    to: item.key === 'accounts' ? '/app/financial/settings' : `/app/financial/settings?section=${item.key}`,
    active: settingsSection === item.key,
  }));
  const tabs = TABS.filter(
    (item) =>
      included(item.key) && perms.can(item.key === 'honoraries' ? 'honoraries.access' : 'financial.access'),
  ).map((item) => (item.key === 'settings' ? { ...item, sectionMenu: settingsSections } : item));
  // Presente também nos avisos de bloqueio: é por ela que se volta às abas liberadas.
  const nav = tabs.length > 0 && (
    <Tabs
      items={tabs}
      value={tab}
      renderLink={(item, props, content) => (
        <Link to={`/app/financial/${item.key}`} {...props}>
          {content}
        </Link>
      )}
      ariaLabel="Financeiro"
    />
  );
  if (!included(tab))
    return (
      <>
        <PageHeader title="Financeiro" />
        {nav}
        <EmptyState
          illustration="lock"
          title="Função fora do plano"
          description="Esta função não está incluída no plano do escritório."
        />
      </>
    );
  if (tab !== 'honoraries' && !perms.can('financial.access'))
    return (
      <>
        <PageHeader title="Financeiro" />
        {nav}
        <EmptyState
          illustration="lock"
          title="Acesso restrito"
          description="Você não tem permissão para acessar o módulo financeiro. Solicite ao administrador do escritório."
        />
      </>
    );
  return (
    <>
      <PageHeader
        title="Financeiro"
        actions={
          tab === 'entries' ? (
            <AddEntryMenu />
          ) : tab === 'honoraries' && perms.can('honoraries.access') ? (
            <AddBillingMenu expenses={billingTab === 'expenses'} />
          ) : undefined
        }
      />
      {nav}
      <div style={{ marginTop: 'var(--space-6)' }}>
        <Suspense fallback={<PageLoading />}>
          {tab === 'entries' && <EntriesTab />}
          {tab === 'bills' && <BillsTab />}
          {tab === 'honoraries' && <HonorariesTab embedded />}
          {tab === 'cash-flow' && <CashFlowTab />}
          {tab === 'settings' && <SettingsTab />}
        </Suspense>
      </div>
    </>
  );
}
