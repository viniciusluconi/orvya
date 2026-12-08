import { useSearchParams } from 'react-router-dom';
import { PageHeader, Tabs } from '@orvya/ui';
import { CaptainMark } from '@/modules/captain/icons';
import NotFoundPage from '@/pages/NotFoundPage';
import { useSaPerms } from '../../ui';
import { EngineTab } from './EngineTab';
import { TenantsTab } from './TenantsTab';

type CaptainTab = 'engine' | 'tenants';

const TABS: { key: CaptainTab; label: string }[] = [
  { key: 'engine', label: 'Motor' },
  { key: 'tenants', label: 'App dos escritórios' },
];

/** Super Admin › Amicus: as contas de IA da plataforma (motor) e a política do Amicus no app dos escritórios. */
export default function CaptainPage() {
  const { canClients } = useSaPerms();
  const [params, setParams] = useSearchParams();
  if (!canClients) return <NotFoundPage />;
  const tab: CaptainTab = params.get('tab') === 'tenants' ? 'tenants' : 'engine';
  const setTab = (t: CaptainTab) => setParams(t === 'engine' ? {} : { tab: t }, { replace: true });
  return (
    <>
      <PageHeader
        title={<span className="inline-flex items-center gap-2"><CaptainMark size={26} /> <span className="captain-text">Amicus</span></span>}
        subtitle="Assistente de IA do app dos escritórios: as contas de IA da plataforma e o que cada plano pode usar."
      />
      <Tabs items={TABS} value={tab} onChange={setTab} ariaLabel="Seções do Amicus" className="mb-4" />
      {tab === 'engine' ? <EngineTab /> : <TenantsTab />}
    </>
  );
}
