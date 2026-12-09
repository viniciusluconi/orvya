import { useSearchParams } from 'react-router-dom';
import { PageHeader, Tabs } from '@orvya/ui';
import { CaptainMark } from '@/modules/captain/icons';
import NotFoundPage from '@/pages/NotFoundPage';
import { useSaPerms } from '../../ui';
import { SettingsTab } from './SettingsTab';
import { TenantsTab } from './TenantsTab';

type CaptainTab = 'settings' | 'tenants';

const TABS: { key: CaptainTab; label: string }[] = [
  { key: 'settings', label: 'Configurações' },
  { key: 'tenants', label: 'App dos escritórios' },
];

/** Super Admin › Captain: a configuração do Captain e o que cada plano e cada escritório podem usar. */
export default function CaptainPage() {
  const { canClients } = useSaPerms();
  const [params, setParams] = useSearchParams();
  if (!canClients) return <NotFoundPage />;
  const tab: CaptainTab = params.get('tab') === 'tenants' ? 'tenants' : 'settings';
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
      {tab === 'settings' ? <SettingsTab /> : <TenantsTab />}
    </>
  );
}
