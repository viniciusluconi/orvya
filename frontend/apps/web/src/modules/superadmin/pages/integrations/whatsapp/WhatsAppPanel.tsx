import { useQuery } from '@tanstack/react-query';
import { Skeleton, TabPanel, Tabs } from '@orvya/ui';
import { api } from '@/lib/api';
import { useUrlTab } from '../../../kit';
import { ErrorCard } from '../../../ui';
import type { TemplateCatalog, WhatsAppConfig, WhatsAppOverview as Overview } from './types';
import { WhatsAppConnection } from './WhatsAppConnection';
import { WhatsAppOverview } from './WhatsAppOverview';
import { WhatsAppTemplates } from './WhatsAppTemplates';

const TABS = ['overview', 'connection', 'templates'] as const;
type Tab = (typeof TABS)[number];

/**
 * Atendimento › WhatsApp: o número da plataforma na Meta Cloud API, que o Atendimento usa para conversar com quem
 * pede ajuda. Visão geral (conta, números e webhook), Conexão (credenciais) e Modelos (os aprovados pela Meta).
 */
export function WhatsAppPanel() {
  const [tab, setTab] = useUrlTab<Tab>(TABS, 'overview');
  const config = useQuery({ queryKey: ['sa', 'integrations', 'whatsapp'], queryFn: ({ signal }) => api.get<WhatsAppConfig>('/superadmin/integrations/whatsapp', undefined, { signal }) });
  const overview = useQuery({ queryKey: ['sa', 'integrations', 'whatsapp', 'overview'], queryFn: ({ signal }) => api.get<Overview>('/superadmin/integrations/whatsapp/overview', undefined, { signal }), enabled: tab === 'overview' });
  const templates = useQuery({ queryKey: ['sa', 'integrations', 'whatsapp', 'templates'], queryFn: ({ signal }) => api.get<TemplateCatalog>('/superadmin/integrations/whatsapp/templates', undefined, { signal }), enabled: tab === 'templates' });
  const current = tab === 'overview' ? overview : tab === 'templates' ? templates : config;

  return (
    <div className="flex flex-col gap-6">
      <Tabs<Tab>
        idPrefix="whatsapp"
        ariaLabel="Seções do WhatsApp"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'overview', label: 'Visão geral' },
          { key: 'connection', label: 'Conexão' },
          { key: 'templates', label: 'Modelos', count: templates.data?.templates.filter((t) => t.status !== 'DELETED').length },
        ]}
      />
      <TabPanel idPrefix="whatsapp" value={tab}>
        {current.isError ? <ErrorCard error={current.error} onRetry={current.refetch} />
          : tab === 'overview' ? (overview.data ? <WhatsAppOverview overview={overview.data} onConnect={() => setTab('connection')} /> : <Skeleton count={6} height={22} />)
            : tab === 'templates' ? (templates.data ? <WhatsAppTemplates catalog={templates.data} configured={config.data?.configured ?? false} /> : <Skeleton count={6} height={22} />)
              : config.data ? <WhatsAppConnection config={config.data} /> : <Skeleton count={6} height={22} />}
      </TabPanel>
    </div>
  );
}
