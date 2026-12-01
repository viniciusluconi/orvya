import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, EmptyState, Icon, PageHeader, Skeleton, type MenuItem } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { BanknoteIcon, CalculatorIcon, ChartColumnIcon, CloudIcon, GavelIcon, GithubIcon, KeyRoundIcon, LandmarkIcon, MailIcon, MessagesSquareIcon, WalletIcon } from './icons';
import { api } from '@/lib/api';
import { relative } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import { EntityCard, ENTITY_CARD_GRID } from '../../kit';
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
  github: <GithubIcon />,
};

/**
 * Integrações em cartões: cada um mostra o serviço, a situação, a fonte da configuração e o último teste. O cartão
 * inteiro leva ao detalhe (onde fica a configuração); o menu ⋮ testa a conexão e liga ou desliga, quando permitido.
 */
export default function IntegrationsOverviewPage() {
  const perms = useSaPerms();
  const q = useQuery({ queryKey: ['sa', 'integrations', 'overview'], queryFn: ({ signal }) => api.get<{ items: IntegrationSummary[] }>('/superadmin/integrations/overview', undefined, { signal }) });
  const test = useConnectionTest();
  const toggle = useIntegrationToggle();
  const items = (q.data?.items ?? []).filter((i) => !['whatsapp', 'ads-conversions', 'github'].includes(i.key));
  const menu = (i: IntegrationSummary): MenuItem[] => [
    { label: 'Testar conexão', onClick: () => test.mutate(i.key), hidden: !i.testable || (!perms.canWrite && !['asaas', 'google', 'odsign'].includes(i.key)), disabled: test.isPending },
    { label: i.toggle?.enabled ? 'Desligar' : 'Ligar', onClick: () => toggle.mutate({ key: i.key, enabled: !i.toggle?.enabled }), hidden: !i.toggle || !perms.canWrite },
  ];
  return (
    <>
      <PageHeader title="Integrações" subtitle="Serviços externos usados pelo Orvya." />
      {q.isError && !q.data ? <ErrorCard error={q.error} onRetry={q.refetch} />
        : q.isLoading ? (
          <div className={ENTITY_CARD_GRID}>{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} height={156} />)}</div>
        ) : !items.length ? (
          <EmptyState illustration="lock" title="Nenhuma integração disponível" description="Seu acesso não inclui as áreas de integrações." />
        ) : (
          <ul aria-label="Integrações" className={cn(ENTITY_CARD_GRID, 'm-0 list-none p-0')}>
            {items.map((i) => <li key={i.key} className="min-w-0"><IntegrationCard item={i} menu={menu(i)} /></li>)}
          </ul>
        )}
    </>
  );
}

function IntegrationCard({ item: i, menu }: { item: IntegrationSummary; menu: MenuItem[] }) {
  return (
    <EntityCard
      title={i.name}
      icon={INTEGRATION_ICON[i.key]}
      iconActive={i.state !== 'off'}
      description={i.description}
      to={integrationPath(i.key)}
      menu={menu}
      status={<>
        <Badge tone={STATE_TONE[i.state]}>{i.stateLabel}</Badge>
        {i.detail && <span className="min-w-0 truncate text-xs text-muted-foreground" title={i.detail}>{i.detail}</span>}
      </>}
      facts={[
        { label: 'Fonte', value: <span title={i.sourceLabel}>{i.sourceLabel}</span> },
        {
          label: 'Último teste',
          value: i.lastTest
            ? <><span className={i.lastTest.ok ? 'text-success' : 'text-destructive'}>{i.lastTest.ok ? 'Aprovado' : 'Falhou'}</span><span className="text-muted-foreground"> · {relative(i.lastTest.at)}</span></>
            : <span className="text-muted-foreground">{i.testable ? 'Nunca testada' : '—'}</span>,
        },
      ]}
    />
  );
}
