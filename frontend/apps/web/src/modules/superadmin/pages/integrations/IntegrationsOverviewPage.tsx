import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, EmptyState, EntityIcon, Kpi, KpiRow, PageHeader, Table, useToast, type Column, type MenuItem } from '@orvya/ui';
import { BanknoteIcon, CalculatorIcon, CircleAlertIcon, CircleCheckIcon, CloudIcon, GavelIcon, GithubIcon, KeyRoundIcon, MailIcon, MessageSquareIcon, Sparkles, WalletIcon } from './icons';
import { api, errorMessage } from '@/lib/api';
import { dateTime, relative } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import { integrationPath } from '../../paths';
import { Footnote, ToneBadge } from '../../kit';
import { ReviewDrawer } from '../features/ReviewDrawer';
import { StartReviewButton } from '../features/ReviewsTab';
import { REVIEW_STATUS_LABEL, REVIEW_STATUS_TONE, type ReviewCatalog } from '../features/reviewTypes';
import { STATE_TONE, type IntegrationKey, type IntegrationSummary } from './types';

export const INTEGRATION_ICON: Record<IntegrationKey, ReactNode> = {
  asaas: <BanknoteIcon />,
  'office-charges': <WalletIcon />,
  smtp: <MailIcon />,
  storage: <CloudIcon />,
  google: <KeyRoundIcon />,
  sms: <MessageSquareIcon />,
  courts: <GavelIcon />,
  indices: <CalculatorIcon />,
  anthropic: <Sparkles />,
  github: <GithubIcon />,
};

/** Teste de conexão de uma integração, com o resultado num aviso; o último teste fica salvo no servidor. */
export function useConnectionTest() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (key: IntegrationKey) => api.post<{ ok: boolean; error?: string | null; detail?: string | null; taskId?: string }>(`/superadmin/integrations/${key}/test`, {}),
    onMutate: () => toast.loading('Testando a conexão…'),
    onSuccess: (r, _key, id) => {
      if (r.taskId) toast.info('Teste enviado ao executor de revisões. O resultado aparece em instantes.', { id });
      else if (r.ok) toast.success(r.detail ?? 'Conexão verificada.', { id });
      else toast.error(r.error ?? 'O teste não passou.', { id });
      void qc.invalidateQueries({ queryKey: ['sa', 'integrations'] });
    },
    onError: (e, _key, id) => toast.error(errorMessage(e), { id }),
  });
}

/** Ligar ou desligar uma integração sem apagar a configuração (quando a integração permite). */
export function useIntegrationToggle() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, enabled }: { key: IntegrationKey; enabled: boolean }) => api.put(`/superadmin/integrations/${key}/enabled`, { enabled }),
    onMutate: (v) => toast.loading(v.enabled ? 'Ligando a integração…' : 'Desligando a integração…'),
    onSuccess: (_r, v, id) => { toast.success(v.enabled ? 'Integração ligada.' : 'Integração desligada.', { id }); void qc.invalidateQueries({ queryKey: ['sa', 'integrations'] }); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
}

/** Integrações: situação de cada serviço externo, fonte da configuração e último teste, num só lugar. */
export default function IntegrationsOverviewPage() {
  const perms = useSaPerms();
  const navigate = useNavigate();
  const [review, setReview] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['sa', 'integrations', 'overview'], queryFn: ({ signal }) => api.get<{ items: IntegrationSummary[] }>('/superadmin/integrations/overview', undefined, { signal }) });
  const reviews = useQuery({ queryKey: ['sa', 'reviews', 'catalog'], queryFn: ({ signal }) => api.get<ReviewCatalog>('/superadmin/reviews/catalog', undefined, { signal }), enabled: perms.canOperations });
  const test = useConnectionTest();
  const toggle = useIntegrationToggle();
  const items = q.data?.items ?? [];
  const targets = new Map((reviews.data?.targets ?? []).map((t) => [t.key, t]));
  const active = items.filter((i) => i.state === 'active').length;
  const errors = items.filter((i) => i.state === 'error').length;
  const env = items.filter((i) => i.source === 'env').length;
  const lastTest = items.map((i) => i.lastTest?.at).filter((at): at is string => !!at).sort().at(-1);
  const columns: Column<IntegrationSummary>[] = [
    {
      key: 'name', header: 'Integração',
      render: (i) => (
        <Link to={integrationPath(i.key)} className="flex items-center gap-3 text-foreground no-underline lg:min-w-64">
          <EntityIcon active={i.state !== 'off'}>{INTEGRATION_ICON[i.key]}</EntityIcon>
          <span className="min-w-0">
            <span className="block font-semibold hover:underline">{i.name}</span>
            <span className="block max-w-md truncate text-xs text-muted-foreground">{i.description}</span>
          </span>
        </Link>
      ),
    },
    { key: 'state', header: 'Situação', render: (i) => <span><Badge tone={STATE_TONE[i.state]}>{i.stateLabel}</Badge>{i.detail && <span className="mt-0.5 block max-w-56 truncate text-xs text-muted-foreground">{i.detail}</span>}</span> },
    { key: 'source', header: 'Fonte', render: (i) => <span className="text-sm">{i.sourceLabel}</span> },
    { key: 'lastTest', header: 'Último teste', render: (i) => i.lastTest ? <span className="whitespace-nowrap"><span className={i.lastTest.ok ? 'text-success' : 'text-destructive'}>{i.lastTest.ok ? 'Aprovado' : 'Falhou'}</span><span className="block text-xs text-muted-foreground">{relative(i.lastTest.at)}</span></span> : <span className="text-muted-foreground">{i.testable ? 'Nunca testada' : '—'}</span> },
    {
      key: 'review', header: 'Revisão por IA', hideBelow: 'lg',
      render: (i) => {
        const target = i.reviewKey ? targets.get(i.reviewKey) : undefined;
        if (!target) return <span className="text-muted-foreground">—</span>;
        const last = target.lastReview;
        return last ? <button type="button" onClick={() => setReview(last.id)}><ToneBadge tone={REVIEW_STATUS_TONE[last.status]}>{REVIEW_STATUS_LABEL[last.status]}</ToneBadge></button> : <span className="text-xs text-muted-foreground">Nunca revisada</span>;
      },
    },
  ];
  const menu = (i: IntegrationSummary): MenuItem[] => {
    const target = i.reviewKey ? targets.get(i.reviewKey) : undefined;
    return [
      { label: 'Configurar', onClick: () => navigate(integrationPath(i.key)) },
      { label: 'Testar conexão', onClick: () => test.mutate(i.key), hidden: !i.testable, disabled: test.isPending },
      { label: i.toggle?.enabled ? 'Desligar' : 'Ligar', onClick: () => toggle.mutate({ key: i.key, enabled: !i.toggle?.enabled }), hidden: !i.toggle || !perms.canWrite },
      ...(target?.lastReview ? [{ separator: true }, { label: 'Ver última revisão', onClick: () => setReview(target.lastReview!.id) }] : []),
    ];
  };
  return (
    <>
      <PageHeader title="Integrações" subtitle="Serviços externos usados pelo Orvya: situação, fonte da configuração e último teste." />
      <KpiRow label="Indicadores" className="mb-6">
        <Kpi label="Integrações ativas" loading={q.isLoading} tone="accent" value={`${active} de ${items.length}`} hint={`${items.filter((i) => i.state === 'untested').length} ainda sem teste`} />
        <Kpi label="Com erro" loading={q.isLoading} tone={errors ? 'danger' : 'success'} icon={errors ? <CircleAlertIcon /> : <CircleCheckIcon />} value={errors} hint={errors ? 'abra a integração para ver a mensagem' : 'nenhuma falha no último teste'} />
        <Kpi label="Definidas no servidor" loading={q.isLoading} value={env} hint="pelo arquivo .env, que tem prioridade" />
        <Kpi label="Último teste" loading={q.isLoading} value={lastTest ? relative(lastTest) : '—'} hint={lastTest ? dateTime(lastTest) : 'nenhum teste registrado'} />
      </KpiRow>
      <Table
        caption="Integrações"
        columns={columns}
        rows={items}
        rowKey={(i) => i.key}
        loading={q.isLoading}
        error={q.isError && !q.data ? <ErrorCard error={q.error} onRetry={q.refetch} /> : undefined}
        rowMenu={menu}
        rowMenuLabel={(i) => `Ações para ${i.name}`}
        empty={<EmptyState compact illustration="lock" title="Nenhuma integração disponível" description="Seu acesso não inclui as áreas de integrações." />}
      />
      <Footnote>
        Credenciais ficam cifradas no banco e aparecem mascaradas. Quando a mesma configuração existe no arquivo .env do servidor, vale a regra de cada integração (indicada na coluna Fonte e no detalhe).
      </Footnote>
      {perms.canOperations && reviews.data && items.some((i) => i.reviewKey) && (
        <section aria-label="Revisar integrações" className="mt-6 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Revisar por IA:</span>
          {items.filter((i) => i.reviewKey && targets.has(i.reviewKey)).map((i) => (
            <span key={i.key} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1">
              {i.name}
              <StartReviewButton target={targets.get(i.reviewKey!)!} catalog={reviews.data} onStarted={setReview} />
            </span>
          ))}
        </section>
      )}
      <ReviewDrawer reviewId={review} onClose={() => setReview(null)} />
    </>
  );
}
