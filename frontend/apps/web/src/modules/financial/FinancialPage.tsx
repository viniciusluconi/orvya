import { Link } from 'react-router-dom';
import { lazy, Suspense } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Banner, Button, Dropdown, EmptyState, PageHeader, PageLoading, Tabs } from '@orvya/ui';
import { useQuickAdd } from '@/app/quickAdd';
import { useMe, usePerms } from '@/lib/auth';

import { AddActionButton } from '@/components/AddButton';
const EntriesTab = lazy(() => import('./EntriesTab'));
const BillsTab = lazy(() => import('./BillsTab'));
const CashFlowTab = lazy(() => import('./CashFlowTab'));
const SettingsTab = lazy(() => import('./SettingsTab'));
const HonorariesTab = lazy(() => import('../billing/BillingPage'));

type Tab = 'entries' | 'bills' | 'honoraries' | 'cash-flow' | 'settings';
const TABS: { key: Tab; label: string }[] = [
  { key: 'entries', label: 'Lançamentos' },
  { key: 'bills', label: 'Faturas' },
  { key: 'honoraries', label: 'Honorários' },
  { key: 'cash-flow', label: 'Fluxo de caixa' },
  { key: 'settings', label: 'Configurações' },
];

/** Menu "ADICIONAR LANÇAMENTO ▾" (Honorário | Outras Entradas | Saída | Transferência). */
export function AddEntryMenu({ label = 'Adicionar lançamento' }: { label?: string }) {
  const quickAdd = useQuickAdd();
  return (
    <Dropdown
      align="end"
      trigger={(p) => (
        <AddActionButton text="Adicionar" label={label} {...p} />
      )}
      items={[
        { label: 'Honorário', onClick: () => quickAdd('HONORARY') },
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
      trigger={(p) => <AddActionButton text="Adicionar" label={expenses ? 'Adicionar despesa' : 'Adicionar honorário'} {...p} />}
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
  const navigate = useNavigate();
  const perms = usePerms();
  const me = useMe();
  // O convite para conhecer os planos só faz sentido em teste ou sem assinatura contratada.
  const trialOrFree = me.tenant?.status === 'TRIAL' || !me.tenant?.subscriptionStatus;
  const tabs = TABS.filter((item) => perms.can(item.key === 'honoraries' ? 'honoraries.access' : 'financial.access'));
  if (tab !== 'honoraries' && !perms.can('financial.access'))
    return (
      <>
        <PageHeader title="Financeiro" />
        <EmptyState illustration="lock" title="Acesso restrito" description="Você não tem permissão para acessar o módulo financeiro. Solicite ao administrador do escritório." />
      </>
    );
  return (
    <>
      <PageHeader
        title="Financeiro"
        actions={tab === 'entries' ? <AddEntryMenu /> : tab === 'honoraries' && perms.can('honoraries.access') ? <AddBillingMenu expenses={billingTab === 'expenses'} /> : undefined}
      />
      {tab !== 'entries' && tab !== 'honoraries' && !perms.planFeature('financial') && trialOrFree && (
        <div style={{ marginBottom: 'var(--space-6)' }}>
          <Banner action={<Button onClick={() => navigate('/app/plan')}>Conhecer planos</Button>}>
            Módulo exclusivo dos planos pagos, mas você pode testar agora.
          </Banner>
        </div>
      )}
      <Tabs items={tabs} value={tab} renderLink={(item, props, content) => <Link to={`/app/financial/${item.key}`} {...props}>{content}</Link>} ariaLabel="Financeiro" />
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
