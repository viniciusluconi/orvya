import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import CertificatePage from '@/modules/signatures/CertificatePage';
import { PageHeader, Skeleton, Tabs, TabPanel, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { ErrorCard, useOperationToast, useSaPerms, type OperationTracking } from '../ui';
import { AvailabilitySummary } from './integrations/AvailabilitySummary';
import { copyActive, useIntegrationTest, type Integrations } from './integrations/shared';
import { AccountsTab, AgentTab, AsaasTab, EmailTab, GoogleTab, MapsTab, StorageTab } from './integrations/tabs';

const INTEGRATION_TABS = [
  { key: 'asaas', label: 'Asaas' },
  { key: 'accounts', label: 'Contas dos escritórios' },
  { key: 'smtp', label: 'E-mail' },
  { key: 'storage', label: 'Armazenamento' },
  { key: 'google', label: 'Login com Google' },
  { key: 'maps', label: 'Google Maps' },
  { key: 'signature', label: 'Assinatura digital' },
  { key: 'courts', label: 'Consultas judiciais' },
  { key: 'agent', label: 'Operação técnica' },
] as const;
type IntegrationTab = (typeof INTEGRATION_TABS)[number]['key'];

export default function IntegrationsPage() {
  const perms = useSaPerms();
  const me = useMe();
  const toast = useToast();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = INTEGRATION_TABS.find(t => t.key === searchParams.get('tab'))?.key ?? 'asaas';
  const tab = requestedTab === 'agent' && !perms.canOperations ? 'courts' : requestedTab;
  const setTab = (key: IntegrationTab) => setSearchParams(previous => {
    const next = new URLSearchParams(previous);
    next.set('tab', key);
    return next;
  }, { replace: true });
  const q = useQuery({
    queryKey: ['sa', 'integrations'],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Integrations>('/superadmin/integrations', undefined, { signal }),
    refetchInterval: (query) => (copyActive(query.state.data?.storage.copy ?? null) ? 3000 : false),
  });
  // Os resultados dos testes e o acompanhamento da cópia sobrevivem à troca de aba.
  const asaasTest = useIntegrationTest('/superadmin/integrations/asaas/test');
  const storageTest = useIntegrationTest('/superadmin/integrations/storage/test');
  const agentTest = useIntegrationTest('/superadmin/integrations/ops-agent/test');
  const smtpTest = useIntegrationTest('/superadmin/integrations/smtp/test', 'Enviando e-mail de teste…');
  const googleTest = useIntegrationTest('/superadmin/integrations/google/test');
  const mapsTest = useIntegrationTest('/superadmin/integrations/maps/test');

  const [copyTracking, setCopyTracking] = useState<OperationTracking | null>(null);
  const storageCopy = useMutation({
    mutationFn: () => api.post('/superadmin/integrations/storage/copy'),
    onMutate: () => toast.loading('Enviando cópia dos arquivos…'),
    onSuccess: (_r, _v, id) => {
      setCopyTracking({ key: q.data?.storage.copy?.queuedAt ?? '', toastId: id });
      toast.loading('Copiando arquivos do MinIO…', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'integrations'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const copy = q.data?.storage.copy ?? null;
  useOperationToast(copyTracking, copy && copy.queuedAt !== copyTracking?.key ? copy : undefined, {
    describe: (current) => {
      if (copyActive(current)) return { running: current.status === 'RUNNING' ? `Copiando arquivos do MinIO… ${current.copied + current.skipped} processados` : 'Copiando arquivos do MinIO…' };
      if (current.status === 'DONE') return { tone: 'success', message: `Cópia concluída: ${current.copied} copiados, ${current.skipped} já existentes.` };
      if (current.status === 'DONE_WITH_ERRORS') return { tone: 'warning', message: `Cópia concluída com falhas: ${current.copied} copiados, ${current.failed} com falha.` };
      return { tone: 'error', message: 'Não foi possível copiar os arquivos. Confira os detalhes no cartão de armazenamento.' };
    },
    whenLeaving: 'Cópia dos arquivos em andamento. Acompanhe o andamento na aba Armazenamento.',
    onSettled: () => setCopyTracking(null),
  });

  const header = <PageHeader title="Integrações" subtitle="Configure cada serviço, confira a conexão e acompanhe os avisos na aba correspondente." />;
  if (q.isError) return <>{header}<ErrorCard error={q.error} onRetry={q.refetch} /></>;
  const d = q.data;
  if (!d) return <>{header}<Skeleton count={8} height={24} /></>;
  return (
    <>
      {header}
      <div className="stack">
        <Tabs<IntegrationTab> idPrefix="sa-integrations" ariaLabel="Integrações da plataforma" items={INTEGRATION_TABS.filter(t => t.key !== 'agent' || perms.canOperations)} value={tab} onChange={setTab} />
        <TabPanel idPrefix="sa-integrations" value={tab}>
          <div className="stack">
            {tab === 'asaas' && <AsaasTab a={d.asaas} test={asaasTest} />}
            {tab === 'accounts' && <AccountsTab d={d} />}
            {tab === 'smtp' && <EmailTab smtp={d.smtp} test={smtpTest} defaultRecipient={me.user.email} />}
            {tab === 'storage' && <StorageTab storage={d.storage} test={storageTest} copying={storageCopy.isPending} onCopy={() => storageCopy.mutate()} />}
            {tab === 'google' && <GoogleTab google={d.google} test={googleTest} />}
            {tab === 'maps' && <MapsTab maps={d.maps} test={mapsTest} />}
            {tab === 'signature' && <CertificatePage embedded />}
            {tab === 'courts' && <AvailabilitySummary />}
            {tab === 'agent' && <AgentTab agent={d.opsAgent} test={agentTest} />}
          </div>
        </TabPanel>
      </div>
    </>
  );
}
