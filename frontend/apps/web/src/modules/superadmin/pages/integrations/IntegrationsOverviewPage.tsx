import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Badge, EmptyState, EntityIcon, Icon, PageHeader, Table, type Column, type MenuItem } from '@orvya/ui';
import { BanknoteIcon, OfficesIcon, CalculatorIcon, ChartColumnIcon, CloudIcon, GavelIcon, GithubIcon, KeyRoundIcon, LandmarkIcon, MailIcon, MessagesSquareIcon, Sparkles, TerminalIcon, WalletIcon } from './icons';
import { api } from '@/lib/api';
import { relative } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import { integrationPath } from '../../paths';
import { useConnectionTest, useIntegrationToggle } from './shared';
import { STATE_TONE, type IntegrationKey, type IntegrationSummary } from './types';

const INTEGRATION_ICON: Record<IntegrationKey, ReactNode> = {
  asaas: <BanknoteIcon />,
  'office-charges': <WalletIcon />,
  smtp: <MailIcon />,
  storage: <CloudIcon />,
  google: <KeyRoundIcon />,
  whatsapp: <MessagesSquareIcon />,
  odsign: <Icon name="file-signature" className="size-5" />,
  'ads-conversions': <ChartColumnIcon />,
  'fabrica-calculos': <LandmarkIcon />,
  courts: <GavelIcon />,
  indices: <CalculatorIcon />,
  anthropic: <Sparkles />,
  'ai-offices': <OfficesIcon />,
  openai: <TerminalIcon />,
  github: <GithubIcon />,
};

/** Integrações: situação de cada serviço externo, fonte da configuração e último teste; a configuração fica no detalhe. */
export default function IntegrationsOverviewPage() {
  const perms = useSaPerms();
  const q = useQuery({ queryKey: ['sa', 'integrations', 'overview'], queryFn: ({ signal }) => api.get<{ items: IntegrationSummary[] }>('/superadmin/integrations/overview', undefined, { signal }) });
  const test = useConnectionTest();
  const toggle = useIntegrationToggle();
  const items = (q.data?.items ?? []).filter((i) => !['whatsapp', 'ads-conversions', 'github'].includes(i.key));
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
  ];
  const menu = (i: IntegrationSummary): MenuItem[] => [
    { label: 'Testar conexão', onClick: () => test.mutate(i.key), hidden: !i.testable || (!perms.canWrite && !['asaas', 'google', 'odsign'].includes(i.key)), disabled: test.isPending },
    { label: i.toggle?.enabled ? 'Desligar' : 'Ligar', onClick: () => toggle.mutate({ key: i.key, enabled: !i.toggle?.enabled }), hidden: !i.toggle || !perms.canWrite },
  ];
  return (
    <>
      <PageHeader title="Integrações" subtitle="Serviços externos usados pelo Orvya." />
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
