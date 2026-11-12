import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Skeleton, Switch, useToast } from '@orvya/ui';
import NotFoundPage from '@/pages/NotFoundPage';
import { api, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { dateTime, relative } from '@/lib/format';
import { ErrorCard, useOperationToast, useSaPerms, type OperationTracking } from '../../ui';
import { integrationPath } from '../../paths';
import { AdminCard, BackLink, DetailHeader, IconCircle, ToneBadge } from '../../kit';
import { ReviewDrawer } from '../features/ReviewDrawer';
import { StartReviewButton } from '../features/ReviewsTab';
import type { ReviewCatalog } from '../features/reviewTypes';
import { copyActive, useIntegrationTest, type Integrations } from './shared';
import { AccountsTab, AsaasTab, EmailTab, GoogleTab, SmsTab, StorageTab } from './tabs';
import { MailOutbox } from './MailOutbox';
import { AnthropicPanel } from './AnthropicPanel';
import { GitHubPanel } from './GitHubPanel';
import { INTEGRATION_ICON, useConnectionTest, useIntegrationToggle } from './IntegrationsOverviewPage';
import { STATE_TONE, type IntegrationKey, type IntegrationSummary } from './types';

/** Como cada integração decide entre o painel e o servidor (regra preservada de cada uma). */
const PRECEDENCE: Partial<Record<IntegrationKey, string>> = {
  asaas: 'A chave definida no servidor (ASAAS_API_KEY) tem prioridade sobre a salva no painel; sem nenhuma, fora de produção, a cobrança roda em modo de testes.',
  smtp: 'O servidor de e-mail definido no servidor (SMTP_HOST) tem prioridade; o painel vale quando ele está vazio. Envios usam a configuração efetiva a cada mensagem, inclusive nos workers.',
  storage: 'A conexão Amazon S3 salva no painel tem prioridade sobre o MinIO da instalação. A troca vale para os próximos arquivos; os existentes são copiados em segundo plano.',
  google: 'O cliente OAuth definido no servidor (GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET) tem prioridade; o do painel vale quando o servidor não define os dois.',
  sms: 'Configurado só no painel. Ligado, todo usuário do aplicativo precisa cadastrar e confirmar o celular por SMS no cadastro, no convite ou no próximo acesso, e a recuperação de senha passa a oferecer o código por SMS. Superadministradores não precisam confirmar.',
  'office-charges': 'Cada escritório conecta a própria conta (Asaas ou Efí) no aplicativo, com credenciais cifradas por conta. O painel só acompanha.',
  anthropic: 'Credenciais definidas no servidor (ANTHROPIC_API_KEY ou CLAUDE_CODE_OAUTH_TOKEN) têm prioridade; modelo, esforço e modo vêm do painel. Usada só pelas revisões do Super Admin.',
  github: 'O token definido no servidor (GITHUB_TOKEN) tem prioridade sobre o salvo no painel. Usado só nas operações de Git que um administrador pede.',
};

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
  const smsTest = useIntegrationTest('/superadmin/integrations/sms/test');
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
      {k === 'smtp' && <><EmailTab smtp={d.smtp} test={smtpTest} defaultRecipient={me.user.email} /><section aria-label="Mensagens"><h2 className="mt-0 mb-3 text-base font-semibold">Mensagens enviadas</h2><MailOutbox /></section></>}
      {k === 'storage' && <StorageTab storage={d.storage} test={storageTest} copying={storageCopy.isPending} onCopy={() => storageCopy.mutate()} />}
      {k === 'google' && <GoogleTab google={d.google} test={googleTest} />}
      {k === 'sms' && <SmsTab sms={d.sms} test={smsTest} defaultPhone={me.user.phone ?? ''} />}
    </div>
  );
}

/**
 * Detalhe de uma integração: situação, fonte efetiva e último teste no cabeçalho; ligar/desligar e testar quando a
 * integração permite; a configuração e o que pede ação logo abaixo.
 */
/** Onde fica o teste das integrações sem teste direto na visão geral (as demais testam depois de configuradas). */
const NO_TEST_HINT: Partial<Record<IntegrationKey, string>> = {
  smtp: 'O envio de teste fica na configuração do e-mail, com o destinatário escolhido.',
  'office-charges': 'Cada escritório testa a própria conta de cobrança.',
  courts: 'Cada fonte e tribunal tem o próprio teste, nas abas abaixo.',
  indices: 'A cobertura de cada índice aparece abaixo; não há teste de conexão.',
};

export default function IntegrationDetailPage() {
  const { key = '' } = useParams();
  const perms = useSaPerms();
  const [review, setReview] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['sa', 'integrations', 'overview'], queryFn: ({ signal }) => api.get<{ items: IntegrationSummary[] }>('/superadmin/integrations/overview', undefined, { signal }) });
  const reviews = useQuery({ queryKey: ['sa', 'reviews', 'catalog'], queryFn: ({ signal }) => api.get<ReviewCatalog>('/superadmin/reviews/catalog', undefined, { signal }), enabled: perms.canOperations });
  const test = useConnectionTest();
  const toggle = useIntegrationToggle();
  if (q.isError) return <><BackLink to={integrationPath()} label="Integrações" /><ErrorCard error={q.error} onRetry={q.refetch} /></>;
  if (!q.data) return <><BackLink to={integrationPath()} label="Integrações" /><Skeleton height={120} /></>;
  const item = q.data.items.find((i) => i.key === key);
  if (!item) return <NotFoundPage />;
  const target = item.reviewKey ? reviews.data?.targets.find((t) => t.key === item.reviewKey) : undefined;
  const k = item.key;
  return (
    <>
      <BackLink to={integrationPath()} label="Integrações" />
      <DetailHeader
        media={<IconCircle size="lg" active={item.state !== 'off'}>{INTEGRATION_ICON[k]}</IconCircle>}
        title={item.name}
        badges={<ToneBadge tone={STATE_TONE[item.state]}>{item.stateLabel}</ToneBadge>}
        meta={`${item.description} Fonte: ${item.sourceLabel}${item.lastTest ? ` · último teste ${relative(item.lastTest.at)} (${item.lastTest.ok ? 'aprovado' : 'falhou'})` : ''}.`}
        alert={item.lastTest && !item.lastTest.ok ? item.lastTest.error ?? 'O último teste não passou.' : item.state === 'error' ? item.detail ?? undefined : undefined}
        actions={<>
          {item.toggle && perms.canWrite && <Switch checked={item.toggle.enabled} disabled={toggle.isPending} label="Ativa no painel" onChange={(enabled) => toggle.mutate({ key: k, enabled })} />}
          {item.testable && !['asaas', 'smtp', 'storage', 'google', 'sms'].includes(k) && <Button variant="outline" loading={test.isPending} onClick={() => test.mutate(k)}>Testar conexão</Button>}
          {target && <StartReviewButton target={target} catalog={reviews.data} onStarted={setReview} />}
          {target?.lastReview && <Button variant="ghost" onClick={() => setReview(target.lastReview!.id)}>Ver revisão</Button>}
        </>}
      />
      <div className="grid items-start gap-6 xl:grid-cols-3">
        <div className="min-w-0 xl:col-span-2">
          {['asaas', 'office-charges', 'smtp', 'storage', 'google', 'sms'].includes(k) && <LegacyIntegration k={k} />}
          {k === 'anthropic' && <AnthropicPanel />}
          {k === 'github' && <GitHubPanel />}
        </div>
        <div className="space-y-6">
          <AdminCard title="Saúde da conexão">
            <p className="m-0 text-sm">{item.stateLabel}{item.detail ? ` · ${item.detail}` : ''}</p>
            <p className="mt-1 mb-0 text-xs text-muted-foreground">{item.lastTest ? `Último teste em ${dateTime(item.lastTest.at)}: ${item.lastTest.ok ? 'aprovado' : item.lastTest.error ?? 'falhou'}.` : item.testable ? 'Ainda não testada.' : NO_TEST_HINT[k] ?? 'Configure a integração para testar a conexão.'}</p>
          </AdminCard>
          {PRECEDENCE[k] && <AdminCard title="Como funciona"><p className="m-0 text-sm text-muted-foreground">{PRECEDENCE[k]}</p></AdminCard>}
        </div>
      </div>
      <ReviewDrawer reviewId={review} onClose={() => setReview(null)} />
    </>
  );
}
