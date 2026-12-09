import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, EmptyState, PageHeader, Skeleton, type MenuItem } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ChartColumnIcon, GithubIcon, LandmarkIcon } from './icons';
import { OdsignSymbol } from '@/modules/odsign/OdsignSymbol';
import { api } from '@/lib/api';
import { relative } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import { EntityCard, ENTITY_CARD_GRID } from '../../kit';
import { integrationPath } from '../../paths';
import { useConnectionTest, useIntegrationToggle } from './shared';
import { STATE_TONE, type IntegrationKey, type IntegrationSummary } from './types';

/** Logo oficial da marca no quadro do cartão (arquivos em public/brand/integrations, baixados dos sites das marcas). */
const Logo = ({ src }: { src: string }) => (
  <img src={src} alt="" className="size-5 rounded-[4px] object-contain" />
);
/** Dois logos sobrepostos no quadro (ex.: Asaas e Efí nas cobranças dos escritórios). */
const LogoPair = ({ first, second }: { first: string; second: string }) => (
  <span className="relative block size-full">
    <img
      src={first}
      alt=""
      className="absolute top-1 left-1 size-[17px] rounded-[4px] bg-white object-contain ring-2 ring-white"
    />
    <img
      src={second}
      alt=""
      className="absolute right-1 bottom-1 size-[17px] rounded-[4px] bg-white object-contain ring-2 ring-white"
    />
  </span>
);
const BRAND = '/brand/integrations';

/**
 * Ícone de cada integração: o logo oficial quando a marca tem um (como os cartões de configuração do Chatwoot) e, sem
 * logo oficial disponível (Fábrica de Cálculos/TRF3, conversões de anúncios), o ícone da função.
 */
const INTEGRATION_ICON: Record<IntegrationKey, ReactNode> = {
  asaas: <Logo src={`${BRAND}/asaas.ico`} />,
  'office-charges': <LogoPair first={`${BRAND}/asaas.ico`} second={`${BRAND}/efi.png`} />,
  smtp: <Logo src={`${BRAND}/hostinger.svg`} />,
  storage: <Logo src={`${BRAND}/amazon-s3.svg`} />,
  google: <Logo src="/google.svg" />,
  odsign: <OdsignSymbol className="size-5" />,
  'ads-conversions': <ChartColumnIcon />,
  'fabrica-calculos': <LandmarkIcon />,
  courts: <Logo src={`${BRAND}/jusbr.ico`} />,
  indices: <Logo src={`${BRAND}/bcb.ico`} />,
  github: <GithubIcon />,
};

/**
 * Integrações em cartões: cada um mostra o serviço, a situação, a fonte da configuração e o último teste. O cartão
 * inteiro leva ao detalhe (onde fica a configuração); o menu ⋮ testa a conexão e liga ou desliga, quando permitido.
 */
export default function IntegrationsOverviewPage() {
  const perms = useSaPerms();
  const q = useQuery({
    queryKey: ['sa', 'integrations', 'overview'],
    queryFn: ({ signal }) =>
      api.get<{ items: IntegrationSummary[] }>('/superadmin/integrations/overview', undefined, { signal }),
  });
  const test = useConnectionTest();
  const toggle = useIntegrationToggle();
  const items = (q.data?.items ?? []).filter((i) => !['ads-conversions', 'github'].includes(i.key));
  const menu = (i: IntegrationSummary): MenuItem[] => [
    {
      label: 'Testar conexão',
      onClick: () => test.mutate(i.key),
      hidden: !i.testable || (!perms.canWrite && !['asaas', 'google', 'odsign'].includes(i.key)),
      disabled: test.isPending,
    },
    {
      label: i.toggle?.enabled ? 'Desligar' : 'Ligar',
      onClick: () => toggle.mutate({ key: i.key, enabled: !i.toggle?.enabled }),
      hidden: !i.toggle || !perms.canWrite,
    },
  ];
  return (
    <>
      <PageHeader title="Integrações" subtitle="Serviços externos usados pelo Orvya." />
      {q.isError && !q.data ? (
        <ErrorCard error={q.error} onRetry={q.refetch} />
      ) : q.isLoading ? (
        <div className={ENTITY_CARD_GRID}>
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} height={156} />
          ))}
        </div>
      ) : !items.length ? (
        <EmptyState
          illustration="lock"
          title="Nenhuma integração disponível"
          description="Seu acesso não inclui as áreas de integrações."
        />
      ) : (
        <ul aria-label="Integrações" className={cn(ENTITY_CARD_GRID, 'm-0 list-none p-0')}>
          {items.map((i) => (
            <li key={i.key} className="min-w-0">
              <IntegrationCard item={i} menu={menu(i)} />
            </li>
          ))}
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
      status={
        <>
          <Badge tone={STATE_TONE[i.state]}>{i.stateLabel}</Badge>
          {i.detail && (
            <span className="min-w-0 truncate text-xs text-muted-foreground" title={i.detail}>
              {i.detail}
            </span>
          )}
        </>
      }
      facts={[
        { label: 'Fonte', value: <span title={i.sourceLabel}>{i.sourceLabel}</span> },
        {
          label: 'Último teste',
          value: i.lastTest ? (
            <>
              <span className={i.lastTest.ok ? 'text-success' : 'text-destructive'}>
                {i.lastTest.ok ? 'Aprovado' : 'Falhou'}
              </span>
              <span className="text-muted-foreground"> · {relative(i.lastTest.at)}</span>
            </>
          ) : (
            <span className="text-muted-foreground">{i.testable ? 'Nunca testada' : '—'}</span>
          ),
        },
      ]}
    />
  );
}
