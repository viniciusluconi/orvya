import { useSearchParams } from 'react-router-dom';
import type { ReactNode } from 'react';
import { Icon, PageHeader, Tabs } from '@orvya/ui';
import { CaptainMark } from '@/modules/captain/icons';
import NotFoundPage from '@/pages/NotFoundPage';
import { useSaPerms } from '../../ui';
import { LegalBaseTab } from './LegalBaseTab';
import { SettingsTab } from './SettingsTab';
import { TenantsTab } from './TenantsTab';

type CaptainTab = 'settings' | 'legal' | 'tenants';

const TABS: { key: CaptainTab; label: string; icon: ReactNode }[] = [
  { key: 'settings', label: 'Configurações', icon: <Icon name="cog" /> },
  { key: 'legal', label: 'Base jurídica', icon: <Icon name="book-open" /> },
  { key: 'tenants', label: 'App dos escritórios', icon: <Icon name="building" /> },
];

/** Super Admin › Assistente: a configuração do Assistente, a base jurídica comum e o que cada plano e escritório podem usar. */
export default function CaptainPage() {
  const { canClients } = useSaPerms();
  const [params, setParams] = useSearchParams();
  if (!canClients) return <NotFoundPage />;
  const raw = params.get('tab');
  const tab: CaptainTab = raw === 'tenants' || raw === 'legal' ? raw : 'settings';
  const setTab = (t: CaptainTab) => setParams(t === 'settings' ? {} : { tab: t }, { replace: true });
  return (
    <>
      <PageHeader
        title={
          <span className="inline-flex items-center gap-2">
            <CaptainMark size={26} /> <span className="captain-text">Assistente</span>
          </span>
        }
        subtitle="O assistente de IA do app dos escritórios: como ele responde e o que cada plano pode usar."
      />
      <Tabs items={TABS} value={tab} onChange={setTab} ariaLabel="Seções do Assistente" className="mb-4" />
      {tab === 'settings' ? <SettingsTab /> : tab === 'legal' ? <LegalBaseTab /> : <TenantsTab />}
    </>
  );
}
