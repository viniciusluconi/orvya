import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BackLink, Badge, Button, Card, PageHeader, Skeleton, Switch, useToast } from '@orvya/ui';
import NotFoundPage from '@/pages/NotFoundPage';
import { api, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { relative } from '@/lib/format';
import { ErrorCard, useOperationToast, useSaPerms, type OperationTracking } from '../../ui';
import { integrationPath, supportPath } from '../../paths';
import { copyActive, useConnectionTest, useIntegrationTest, useIntegrationToggle, type Integrations } from './shared';
import { AccountsTab, AsaasTab, EmailTab, GoogleTab, OdsignTab, StorageTab } from './tabs';
import { MailOutbox } from './MailOutbox';
import { AnthropicPanel } from './AnthropicPanel';
import { AiOfficesPanel } from './AiOfficesPanel';
import { AiCreditsPanel } from './AiCreditsPanel';
import { OpenAiPanel } from './OpenAiPanel';
import { WhatsAppPanel } from './whatsapp/WhatsAppPanel';
import { STATE_TONE, type IntegrationKey, type IntegrationSummary } from './types';
import { AdsConversionsPanel } from './AdsConversionsPanel';
import { FabricaCalculosPanel } from './FabricaCalculosPanel';

function LegacyIntegration({ k }: { k: IntegrationKey }) {
  const me = useMe();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['sa', 'integrations', 'aggregate'],
    queryFn: ({ signal }) => api.get<Integrations>('/superadmin/integrations', undefined, { signal }),
    refetchInterval: (query) => (copyActive(query.state.data?.storage.copy ?? null) ? 3000 : false),
  });
  const asaasTest = useIntegrationTest('/superadmin/integrations/asaas/test');
  const storageTest = useIntegrationTest('/superadmin/integrations/storage/test');
  const smtpTest = useIntegrationTest('/superadmin/integrations/smtp/test', 'Enviando e-mail de teste…');
  const googleTest = useIntegrationTest('/superadmin/integrations/google/test');
  const odsignTest = useIntegrationTest('/superadmin/integrations/odsign/test');
  const [copyTracking, setCopyTracking] = useState<OperationTracking | null>(null);
  const storageCopy = useMutation({
    mutationFn: () => api.post('/superadmin/integrations/storage/copy'),
    onMutate: () => toast.loading('Enviando cópia dos arquivos…'),
    onSuccess: (_r, _v, id) => {
      setCopyTracking({ key: q.data?.storage.copy?.queuedAt ?? '', toastId: id });
      toast.loading('Copiando arquivos do MinIO…', { id });
      void qc.invalidateQueries({ queryKey: ['sa', 'integrations'] });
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
    whenLeaving: 'Cópia dos arquivos em andamento. Acompanhe na integração de armazenamento.',
    onSettled: () => setCopyTracking(null),
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  if (!d) return <Skeleton count={6} height={22} />;
  return (
    <div className="space-y-6">
      {k === 'asaas' && <AsaasTab a={d.asaas} test={asaasTest} />}
      {k === 'office-charges' && <AccountsTab d={d} />}
      {k === 'smtp' && <><EmailTab smtp={d.smtp} test={smtpTest} defaultRecipient={me.user.email} /><Card title="Mensagens enviadas" flush><MailOutbox /></Card></>}
      {k === 'storage' && <StorageTab storage={d.storage} test={storageTest} copying={storageCopy.isPending} onCopy={() => storageCopy.mutate()} />}
      {k === 'google' && <GoogleTab google={d.google} test={googleTest} />}
      {k === 'odsign' && <OdsignTab odsign={d.odsign} test={odsignTest} />}
    </div>
  );
}

/**
 * Detalhe de uma integração: situação, fonte efetiva e último teste no cabeçalho; ligar/desligar e testar quando a
 * integração permite; a configuração e o que pede ação logo abaixo, na largura toda.
 */
export default function IntegrationDetailPage({ section }: { section?: 'whatsapp' | 'ads-conversions' }) {
  const { key = '' } = useParams();
  const [params] = useSearchParams();
  const me = useMe();
  const perms = useSaPerms();
  const available = section !== 'whatsapp' || me.features?.support === true;
  const q = useQuery({
    queryKey: ['sa', 'integrations', 'overview'],
    queryFn: ({ signal }) => api.get<{ items: IntegrationSummary[] }>('/superadmin/integrations/overview', undefined, { signal }),
    enabled: available,
  });
  const test = useConnectionTest();
  const toggle = useIntegrationToggle();
  if (!available) return <NotFoundPage />;
  const back = section === 'whatsapp'
    ? perms.canClients && <BackLink to={supportPath(params.get('conversation'))} label="Conversas" />
    : section === 'ads-conversions'
      ? perms.canClients && <BackLink to="/superadmin/acquisition" label="Aquisição" />
      : <BackLink to={integrationPath()} label="Integrações" />;
  if (q.isError) return <>{back}<ErrorCard error={q.error} onRetry={q.refetch} /></>;
  if (!q.data) return <>{back}<Skeleton height={120} /></>;
  const item = q.data.items.find((i) => i.key === (section ?? key));
  if (!item) return <NotFoundPage />;
  const k = item.key;
  return (
    <>
      <PageHeader
        back={back}
        summary
        title={item.name}
        badges={<Badge tone={STATE_TONE[item.state]}>{item.stateLabel}</Badge>}
        subtitle={`${item.description} Fonte: ${item.sourceLabel}${item.lastTest ? ` · último teste ${relative(item.lastTest.at)} (${item.lastTest.ok ? 'aprovado' : 'falhou'})` : ''}.`}
        alert={item.lastTest && !item.lastTest.ok ? item.lastTest.error ?? 'O último teste não passou.' : item.state === 'error' ? item.detail ?? undefined : undefined}
        actions={<>
          {item.toggle && perms.canWrite && <Switch checked={item.toggle.enabled} disabled={toggle.isPending} label="Ativa no painel" onChange={(enabled) => toggle.mutate({ key: k, enabled })} />}
          {item.testable && perms.canWrite && !['asaas', 'smtp', 'storage', 'google', 'odsign', 'openai'].includes(k) && <Button variant="outline" loading={test.isPending} onClick={() => test.mutate(k)}>Testar conexão</Button>}
        </>}
      />
      {['asaas', 'office-charges', 'smtp', 'storage', 'google', 'odsign'].includes(k) && <LegacyIntegration k={k} />}
      {k === 'anthropic' && <AnthropicPanel />}
      {k === 'ai-offices' && (
        <div className="space-y-6">
          <AiOfficesPanel />
          <AiCreditsPanel />
        </div>
      )}
      {k === 'openai' && <OpenAiPanel />}
      {k === 'whatsapp' && <WhatsAppPanel />}
      {k === 'ads-conversions' && <AdsConversionsPanel />}
      {k === 'fabrica-calculos' && <FabricaCalculosPanel />}
    </>
  );
}
