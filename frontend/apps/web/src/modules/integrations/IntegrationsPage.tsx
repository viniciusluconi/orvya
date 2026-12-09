import type { ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Button,
  EmptyState,
  Field,
  Icon,
  PageHeader,
  SecondarySidebar,
  Select,
  Skeleton,
  type StatusTone,
  type TabItem,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import { useAccounts, type Account } from '@/modules/financial/api';
import { ChargeProviderSettings } from '@/modules/financial/charge-provider/ChargeProviderPage';
import { AdminTabs } from '@/modules/admin/AdminTabs';
import { OdsignSettings } from '@/modules/odsign/OdsignSettingsPage';
import { useOdsignConnection, useOdsignEnabled } from '@/modules/odsign/api';
import { CalendarTab } from '@/modules/profile/ProfilePage';
import { GoogleLinkCard } from '@/modules/profile/GoogleLinkCard';

type Item = 'odsign' | 'cobrancas' | 'agenda' | 'google';
type Status = { tone: StatusTone; label: string } | null;

const OFFICE = 'Do escritório';
const PERSONAL = 'Pessoais';

/** Título da integração escolhida (e uma frase, quando ajuda), acima das configurações dela. */
function Panel({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-4">
      <header className="flex min-w-0 flex-col gap-1">
        <h2 className="m-0 font-heading text-xl">{title}</h2>
        {description && (
          <p className="m-0 max-w-[960px] text-sm [overflow-wrap:anywhere] text-muted-foreground">
            {description}
          </p>
        )}
      </header>
      {children}
    </section>
  );
}

const accountLabel = (a: Account) =>
  `${a.name}${a.chargeEnabled ? ' · credenciada' : a.chargeStatus === 'WEBHOOK_PENDING' ? ' · credenciamento pendente' : ''}${a.isActive ? '' : ' (inativa)'}`;

/**
 * Cobranças: o credenciamento é por conta financeira. Abre a credenciada (ou a pendente, ou a primeira ativa) e, com
 * mais de uma conta, a escolha fica na própria página (`?conta=`).
 */
function ChargesPanel() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const accounts = useAccounts();
  if (accounts.isLoading) return <Skeleton height={160} />;
  if (accounts.isError) return <ErrorCard error={accounts.error} onRetry={() => accounts.refetch()} />;
  const list = accounts.data ?? [];
  if (!list.length) {
    return (
      <EmptyState
        compact
        illustration="bank"
        title="Nenhuma conta financeira"
        description="O credenciamento é feito numa conta financeira."
        action={
          <Button onClick={() => navigate('/app/financial/settings')}>Cadastrar conta financeira</Button>
        }
      />
    );
  }
  const preferred =
    list.find((a) => a.chargeEnabled) ??
    list.find((a) => a.chargeStatus === 'WEBHOOK_PENDING') ??
    list.find((a) => a.isActive) ??
    list[0];
  const current = list.find((a) => a.id === params.get('conta')) ?? preferred;
  return (
    <>
      {list.length > 1 ? (
        <div className="w-full max-w-sm">
          <Field label="Conta financeira">
            <Select
              value={current.id}
              onChange={(e) =>
                setParams(
                  (p) => {
                    const next = new URLSearchParams(p);
                    next.set('conta', e.target.value);
                    return next;
                  },
                  { replace: true },
                )
              }
              options={list.map((a) => ({ value: a.id, label: accountLabel(a) }))}
            />
          </Field>
        </div>
      ) : (
        <p className="m-0 text-sm text-muted-foreground">
          Conta financeira: <span className="text-foreground">{current.name}</span>
        </p>
      )}
      <ChargeProviderSettings key={current.id} accountId={current.id} embedded />
    </>
  );
}

/**
 * Integrações (Configurações › Integrações): menu secundário com as integrações do escritório e as pessoais; cada item
 * abre direto as configurações dela (`/app/integrations/<item>`), com a situação de cada conexão ao lado do nome.
 */
export default function IntegrationsPage() {
  const { item } = useParams();
  const perms = usePerms();
  const me = useMe();
  const canFinance = perms.can('financial.access');

  // Sem acesso ao financeiro o item de cobranças não aparece e a API recusaria (403): nem consulta as contas.
  const accounts = useAccounts(canFinance);
  const pub = useQuery({
    queryKey: ['public', 'settings'],
    queryFn: ({ signal }) =>
      api.get<{ googleLoginEnabled?: boolean }>('/public/settings', undefined, { signal }),
    staleTime: 300_000,
  });
  // ODSign: conta de assinatura eletrônica do escritório (o módulo só existe com a funcionalidade ligada pela API).
  const odsignEnabled = useOdsignEnabled();
  const odsign = useOdsignConnection(odsignEnabled);
  const google = me.user.google;
  const showGoogle = !!google || !!pub.data?.googleLoginEnabled || (pub.isLoading && item === 'google');

  const credentialed = (accounts.data ?? []).some((a) => a.chargeEnabled);
  const pending = (accounts.data ?? []).some((a) => !a.chargeEnabled && a.chargeStatus === 'WEBHOOK_PENDING');
  const status: Record<Item, Status> = {
    odsign: !odsign.data?.status
      ? null
      : odsign.data.status === 'ACTIVE'
        ? { tone: 'success', label: 'Conectada' }
        : odsign.data.status === 'ACCOUNT_INACTIVE'
          ? { tone: 'warning', label: 'Conta parada no ODSign' }
          : { tone: 'danger', label: odsign.data.statusLabel ?? 'Reconexão necessária' },
    cobrancas: credentialed
      ? { tone: 'success', label: 'Conta credenciada' }
      : pending
        ? { tone: 'warning', label: 'Credenciamento pendente' }
        : null,
    agenda: null,
    google: google ? { tone: 'success', label: 'Conectada' } : null,
  };
  // A situação de cada conexão ao lado do nome: a mesma bolinha das abas (`status`), com o texto para leitores de tela.
  const items: TabItem<Item>[] = [
    {
      key: 'odsign',
      label: 'ODSign',
      icon: <Icon name="file-signature" />,
      group: OFFICE,
      hidden: !odsignEnabled,
      status: status.odsign,
    },
    {
      key: 'cobrancas',
      label: 'Cobranças',
      icon: <Icon name="hand-holding-usd" />,
      group: OFFICE,
      hidden: !canFinance,
      status: status.cobrancas,
    },
    { key: 'agenda', label: 'Agenda no calendário', icon: <Icon name="calendar-alt" />, group: PERSONAL },
    {
      key: 'google',
      label: 'Conta Google',
      icon: <Icon name="user" />,
      group: PERSONAL,
      hidden: !showGoogle,
      status: status.google,
    },
  ];
  const visible = items.filter((entry) => !entry.hidden);
  const active = visible.find((entry) => entry.key === item)?.key ?? visible[0].key;

  return (
    <>
      <AdminTabs active="integrations" />
      {/* Abaixo das abas de Configurações o nome da aba não se repete; quem não as vê (sem acesso às configurações) fica com o título. */}
      {!perms.can('admin.access') && <PageHeader title="Integrações" />}
      <SecondarySidebar<Item>
        ariaLabel="Integrações"
        items={items}
        value={active}
        renderLink={(entry, props, content) => (
          <Link to={`/app/integrations/${entry.key}`} {...props}>
            {content}
          </Link>
        )}
      >
        {/* O menu já separa as do escritório das pessoais: os painéis não repetem "vale para toda a equipe". */}
        {active === 'odsign' && (
          <Panel title="ODSign (assinatura eletrônica)">
            <OdsignSettings />
          </Panel>
        )}
        {active === 'cobrancas' && (
          <Panel title="Cobranças (Asaas ou Efí Bank)">
            <ChargesPanel />
          </Panel>
        )}
        {active === 'agenda' && (
          <Panel
            title="Agenda no seu calendário"
            description="Eventos, audiências e prazos. As tarefas não entram."
          >
            <CalendarTab />
          </Panel>
        )}
        {active === 'google' && (
          <Panel title="Conta Google" description="Entre no Orvya com um clique.">
            <GoogleLinkCard embedded />
          </Panel>
        )}
        <p className="m-0 flex items-center gap-2 text-sm text-muted-foreground">
          <Icon name="question-circle" size="sm" aria-hidden />
          <span>
            Precisa de ajuda com alguma integração? <Link to="/app/support">Acesse o Suporte</Link>.
          </span>
        </p>
      </SecondarySidebar>
    </>
  );
}
