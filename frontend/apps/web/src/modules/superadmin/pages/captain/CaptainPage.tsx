import { useSearchParams } from 'react-router-dom';
import { PageHeader, Tabs } from '@orvya/ui';
import { CaptainMark } from '@/modules/captain/icons';
import NotFoundPage from '@/pages/NotFoundPage';
import { useSaPerms } from '../../ui';
import { LegalBaseTab } from './LegalBaseTab';
import { SettingsTab } from './SettingsTab';
import { TenantsTab } from './TenantsTab';

type CaptainTab = 'settings' | 'legal' | 'tenants';

const TABS: { key: CaptainTab; label: string }[] = [
  { key: 'settings', label: 'Configurações' },
  { key: 'legal', label: 'Base jurídica' },
  { key: 'tenants', label: 'App dos escritórios' },
];

/** Super Admin › Captain: a configuração do Captain, a base jurídica comum e o que cada plano e escritório podem usar. */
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
            <CaptainMark size={26} /> <span className="captain-text">Captain</span>
          </span>
        }
        subtitle="O assistente de IA do app dos escritórios: como ele responde e o que cada plano pode usar."
      />
      <Tabs items={TABS} value={tab} onChange={setTab} ariaLabel="Seções do Captain" className="mb-4" />
      {tab === 'settings' ? <SettingsTab /> : tab === 'legal' ? <LegalBaseTab /> : <TenantsTab />}
    </>
  );
}
