import { OdsignSymbol } from '@/modules/odsign/OdsignSymbol';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, EmptyState, EntityIcon, PageHeader, Table, useToast, type Column, type MenuItem } from '@orvya/ui';
import { BanknoteIcon, OfficesIcon, CalculatorIcon, ChartColumnIcon, CloudIcon, GavelIcon, GithubIcon, KeyRoundIcon, LandmarkIcon, MailIcon, MessagesSquareIcon, Sparkles, TerminalIcon, WalletIcon } from './icons';
import { api, errorMessage } from '@/lib/api';
import { relative } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import { integrationPath } from '../../paths';
import { STATE_TONE, type IntegrationKey, type IntegrationSummary } from './types';

const INTEGRATION_ICON: Record<IntegrationKey, ReactNode> = {
  asaas: <BanknoteIcon />,
  'office-charges': <WalletIcon />,
  smtp: <MailIcon />,
  storage: <CloudIcon />,
  google: <KeyRoundIcon />,
  whatsapp: <MessagesSquareIcon />,
  odsign: <OdsignSymbol className="size-5" />,
  'ads-conversions': <ChartColumnIcon />,
  'fabrica-calculos': <LandmarkIcon />,
  courts: <GavelIcon />,
  indices: <CalculatorIcon />,
  anthropic: <Sparkles />,
  'ai-offices': <OfficesIcon />,
  openai: <TerminalIcon />,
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

/** Integrações: situação de cada serviço externo, fonte da configuração e último teste; a configuração fica no detalhe. */
export default function IntegrationsOverviewPage() {
  const perms = useSaPerms();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['sa', 'integrations', 'overview'], queryFn: ({ signal }) => api.get<{ items: IntegrationSummary[] }>('/superadmin/integrations/overview', undefined, { signal }) });
  const test = useConnectionTest();
  const toggle = useIntegrationToggle();
  const items = q.data?.items ?? [];
  const columns: Column<IntegrationSummary>[] = [
    {
      key: 'name', header: 'Integração',
      render: (i) => (
        <Link to={integrationPath(i.key)} className="flex items-center gap-3 text-foreground no-underline lg:min-w-64">
          <EntityIcon active={i.state !== 'off'}>{INTEGRATION_ICON[i.key]}</EntityIcon>
          <span className="min-w-0">
            <span className="block hover:underline">{i.name}</span>
            <span className="block max-w-md truncate text-xs text-muted-foreground">{i.description}</span>
          </span>
        </Link>
      ),
    },
    { key: 'state', header: 'Situação', render: (i) => <span><Badge tone={STATE_TONE[i.state]}>{i.stateLabel}</Badge>{i.detail && <span className="mt-0.5 block max-w-56 truncate text-xs text-muted-foreground">{i.detail}</span>}</span> },
    { key: 'source', header: 'Fonte', render: (i) => <span className="text-sm">{i.sourceLabel}</span> },
    { key: 'lastTest', header: 'Último teste', render: (i) => i.lastTest ? <span className="whitespace-nowrap"><span className={i.lastTest.ok ? 'text-success' : 'text-destructive'}>{i.lastTest.ok ? 'Aprovado' : 'Falhou'}</span><span className="block text-xs text-muted-foreground">{relative(i.lastTest.at)}</span></span> : <span className="text-muted-foreground">{i.testable ? 'Nunca testada' : '—'}</span> },
  ];
  const menu = (i: IntegrationSummary): MenuItem[] => [
    { label: 'Configurar', onClick: () => navigate(integrationPath(i.key)) },
    { label: 'Testar conexão', onClick: () => test.mutate(i.key), hidden: !i.testable, disabled: test.isPending },
    { label: i.toggle?.enabled ? 'Desligar' : 'Ligar', onClick: () => toggle.mutate({ key: i.key, enabled: !i.toggle?.enabled }), hidden: !i.toggle || !perms.canWrite },
  ];
  return (
    <>
      <PageHeader title="Integrações" subtitle="Serviços externos usados pelo Orvya: situação, fonte da configuração e último teste." />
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
    </>
  );
}
