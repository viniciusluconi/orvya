import { useEffect, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  BackLink,
  Badge,
  Banner,
  Button,
  Card,
  DescriptionList,
  FormStack,
  Icon,
  PageHeader,
  ProgressBar,
  PageLoading,
  useConfirm,
  useToast,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { date, dateTime, relative } from '@/lib/format';
import {
  CONNECTION_KEY,
  ODSIGN_KEY,
  sendingPaused,
  useOdsignConnection,
  type AuthMethod,
  type OdsignConnection,
  type OdsignPlan,
  type PlanUsage,
} from './api';
import { OdsignConnectButton, OdsignConnectCta } from './ConnectButton';
import { authMethod } from './labels';
import { OdsignSymbol } from './OdsignSymbol';
import { OdsignAppLink } from './parts';
import { useOdsignConnect } from './useOdsignConnect';

const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = {
  ACTIVE: 'success',
  ACCOUNT_INACTIVE: 'warning',
  RECONNECT_REQUIRED: 'danger',
  REVOKED: 'danger',
};

/** ODSign › Configurações: conexão da conta do escritório (administradores), plano do ODSign e preferências. */
export default function OdsignSettingsPage() {
  return (
    <>
      <PageHeader
        title="Configurações do ODSign"
        back={<BackLink to="/app/odsign" label="Assinatura digital" />}
      />
      <OdsignSettings />
    </>
  );
}

/** Uso do mês com barra: ilimitado, não incluído ou "x de y". */
function UsageRow({
  label,
  usage,
  paused,
}: {
  label: string;
  usage: PlanUsage | undefined;
  paused: boolean;
}) {
  if (!usage) return null;
  const limited = usage.limit !== null && usage.limit > 0;
  const pct = limited ? Math.min(100, Math.round((usage.used / (usage.limit as number)) * 100)) : 0;
  const text =
    // Com os envios parados, o ODSign zera os limites: só o que já saiu no mês interessa.
    paused
      ? `${usage.used} no mês`
      : usage.limit === null
        ? `${usage.used} no mês · ilimitado`
        : usage.limit === 0
          ? 'Não incluído no plano'
          : `${usage.used} de ${usage.limit} no mês`;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-between gap-3 text-sm">
        <span>{label}</span>
        <span className="text-muted-foreground">{text}</span>
      </div>
      {limited && (
        <ProgressBar
          value={pct}
          label={label}
          valueText={text}
          tone={pct >= 90 ? 'warning' : 'primary'}
          className="h-1.5 flex-none"
        />
      )}
    </div>
  );
}

/**
 * O que o plano não inclui, numa linha só (as formas incluídas não são listadas). O motivo de cada uma aparece no
 * Configurar envelope, ao lado da opção. Só entram as formas que o Orvya oferece e, com os envios parados, nenhuma: o
 * ODSign as mostra indisponíveis por isso, e não pelo plano.
 */
function Unavailable({ plan }: { plan: OdsignPlan }) {
  if (sendingPaused(plan)) return null;
  const off = [
    ...(plan.capabilities.channels ?? []).filter((a) => !a.available).map((a) => `Envio por ${a.label}`),
    ...(plan.capabilities.auth_methods ?? [])
      .filter((a) => !a.available && authMethod(a.key as AuthMethod))
      .map((a) => a.label),
  ];
  if (!off.length) return null;
  return <p className="m-0 text-sm text-muted-foreground">Fora do plano: {off.join(' · ')}</p>;
}

/** Plano da conta ODSign conectada: só para mostrar e orientar (quem decide no envio é o ODSign). */
export function OdsignPlanCard({ plan }: { plan: OdsignPlan }) {
  const p = plan.plan;
  const paused = sendingPaused(plan);
  const situation = p.until ? `${p.status_label} até ${date(p.until)}` : p.status_label;
  return (
    <Card
      title="Plano no ODSign"
      icon={<Icon name="receipt" size="lg" />}
      action={
        <Badge tone={['active', 'free', 'trial'].includes(p.status) ? 'success' : 'warning'}>
          {situation}
        </Badge>
      }
    >
      <FormStack>
        <p className="m-0 text-sm">
          Plano <strong>{p.name ?? '—'}</strong>
          {p.free ? ' (gratuito)' : ''}
        </p>
        <div className="flex flex-col gap-3">
          <UsageRow label="Envelopes" usage={plan.usage.envelopes} paused={paused} />
          <UsageRow label="Envios por WhatsApp" usage={plan.usage.whatsapp} paused={paused} />
          <UsageRow label="Envios por SMS" usage={plan.usage.sms} paused={paused} />
        </div>
        <Unavailable plan={plan} />
        {plan.links.plan && <OdsignAppLink url={plan.links.plan}>Mudar de plano no ODSign</OdsignAppLink>}
      </FormStack>
    </Card>
  );
}

/** Conta, plano e preferências do ODSign, sem cabeçalho: na página do módulo e em Configurações › Integrações. */
export function OdsignSettings() {
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const refreshMe = useRefreshMe();
  const connection = useOdsignConnection(true, true);
  const connect = useOdsignConnect();
  const [params, setParams] = useSearchParams();

  // Volta pela mesma aba (janela bloqueada): a página de retorno trouxe a tentativa.
  const attemptParam = params.get('tentativa');
  useEffect(() => {
    if (!attemptParam) return;
    connect.resume(attemptParam);
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.delete('tentativa');
        return n;
      },
      { replace: true },
    );
  }, [attemptParam]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = (data: OdsignConnection) => {
    qc.setQueryData(CONNECTION_KEY, data);
    void qc.invalidateQueries({ queryKey: ODSIGN_KEY });
  };
  const refresh = useMutation({
    mutationFn: () => api.post<OdsignConnection>('/odsign/connection/test'),
    onSuccess: (data) => {
      apply(data);
      toast.success(data.message ?? 'Dados atualizados.');
    },
    onError: (e) => {
      void connection.refetch();
      toast.error(errorMessage(e));
    },
  });
  const sync = useMutation({
    mutationFn: () => api.post<{ imported: number; updated: number }>('/odsign/sync'),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ODSIGN_KEY });
      toast.success(`Sincronizado: ${r.imported} novo(s) e ${r.updated} alterado(s).`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const disconnect = useMutation({
    mutationFn: () => api.del<OdsignConnection>('/odsign/connection'),
    onSuccess: (data) => {
      void qc.invalidateQueries({ queryKey: ODSIGN_KEY });
      void refreshMe();
      toast.success(
        data?.revokedOnOdsign === false
          ? 'ODSign desconectado no Orvya. O ODSign não respondeu: confira em Configurações › API › Aplicativos conectados, no ODSign.'
          : 'ODSign desconectado. Os envelopes e os vínculos continuam no Orvya.',
      );
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (connection.isLoading) return <PageLoading />;
  if (connection.isError || !connection.data)
    return <ErrorCard error={connection.error} onRetry={() => connection.refetch()} />;
  const c = connection.data;

  if (!c.canManage) {
    return (
      <Banner tone="info" title="Só administradores do escritório configuram a integração">
        {c.connected
          ? `A conta ODSign ${c.account?.name ?? ''} está conectada.`
          : 'Peça a um administrador para conectar a conta ODSign do escritório.'}
      </Banner>
    );
  }

  const start = (mode: 'connect' | 'signup' | 'switch') => void connect.start(mode);
  const status: ReactNode = c.status ? (
    <Badge tone={STATUS_TONE[c.status] ?? 'neutral'}>{c.statusLabel}</Badge>
  ) : (
    <Badge tone="neutral">Não conectada</Badge>
  );
  const stopped = c.status && c.status !== 'ACTIVE';

  // Conta e documentos na coluna principal; o plano numa coluna estreita ao lado quando cabe. A mesma tela entra em
  // Configurações › Integrações, mais estreita: a medida é a do próprio bloco (@container), e lá as colunas empilham.
  return (
    <div className="@container">
      {connect.dialogs}
      <div className="flex flex-col gap-6 @4xl:flex-row @4xl:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          {/* Símbolo em 24 px (12/12/2026): o cartão põe todo ícone do título em 20 px, e o desenho do ODSign tem folga
              interna, então sem o ! ele ficava com cerca de 17 px. */}
          <Card
            title="Conta ODSign"
            icon={<OdsignSymbol className="size-6! [&>svg]:size-full!" />}
            action={status}
          >
            <FormStack>
              {/* Conta criada junto com o cadastro do escritório: sendo preparada, ou o e-mail já tinha conta no ODSign. */}
              {c.provision && (
                <Banner
                  tone={c.provision.status === 'PENDING' ? 'info' : 'warning'}
                  title={
                    c.provision.status === 'PENDING'
                      ? 'Preparando a conta de assinaturas do escritório'
                      : c.provision.status === 'EMAIL_TAKEN'
                        ? 'Este e-mail já tem conta no ODSign'
                        : 'A conta de assinaturas não foi criada automaticamente'
                  }
                >
                  {c.provision.message}
                </Banner>
              )}
              {!c.status && c.provision?.status !== 'PENDING' && (
                <div className="flex justify-center py-2">
                  <OdsignConnectCta start={start} busy={connect.busy} available={c.oauthAvailable} />
                </div>
              )}
              {c.status && (
                <DescriptionList
                  inline
                  items={[
                    ['Conta', c.account?.name ?? '—'],
                    [
                      'Conectada como',
                      c.connectedAs
                        ? `${c.connectedAs.name}${c.connectedAs.roleLabel ? ` · ${c.connectedAs.roleLabel}` : ''}`
                        : '—',
                    ],
                    [
                      'Conectada por',
                      c.connectedBy
                        ? `${c.connectedBy.name}${c.connectedAt ? ` em ${dateTime(c.connectedAt)}` : ''}`
                        : '—',
                    ],
                    ['Última conferência', c.lastCheckedAt ? dateTime(c.lastCheckedAt) : '—'],
                  ]}
                />
              )}
              {stopped && (
                <Banner
                  tone={c.status === 'ACCOUNT_INACTIVE' ? 'warning' : 'danger'}
                  title={
                    c.status === 'ACCOUNT_INACTIVE'
                      ? 'A conta está parada no ODSign'
                      : c.status === 'REVOKED'
                        ? 'Desconectada pelo ODSign'
                        : 'Reconecte o ODSign'
                  }
                >
                  {c.reason ??
                    c.lastError ??
                    (c.status === 'ACCOUNT_INACTIVE'
                      ? 'Envios e downloads voltam sozinhos quando a conta for reativada no ODSign.'
                      : 'Os envelopes e os vínculos continuam no Orvya.')}
                </Banner>
              )}
              {c.status && (
                <div className="flex flex-wrap gap-2">
                  {(c.status === 'RECONNECT_REQUIRED' || c.status === 'REVOKED') && (
                    <OdsignConnectButton
                      size="sm"
                      busy={connect.busy}
                      disabled={!c.oauthAvailable}
                      onClick={() => start('connect')}
                    />
                  )}
                  {c.connected && (
                    <Button
                      variant="outline"
                      icon={<Icon name="sync-alt" />}
                      loading={refresh.isPending}
                      onClick={() => refresh.mutate()}
                    >
                      Atualizar dados
                    </Button>
                  )}
                  {c.connected && (
                    <Button
                      variant="outline"
                      icon={<Icon name="exchange" />}
                      disabled={connect.busy || !c.oauthAvailable}
                      onClick={() => start('switch')}
                    >
                      Trocar de conta
                    </Button>
                  )}
                  <Button
                    variant="destructive"
                    loading={disconnect.isPending}
                    onClick={async () => {
                      if (
                        await confirm({
                          title: 'Desconectar o ODSign?',
                          message:
                            'O Orvya para de enviar e de acompanhar envelopes, e a conexão é desfeita também no ODSign. Envelopes, vínculos e preferências continuam no Orvya.',
                          danger: true,
                          confirmLabel: 'Desconectar',
                        })
                      )
                        disconnect.mutate();
                    }}
                  >
                    Desconectar
                  </Button>
                </div>
              )}
            </FormStack>
          </Card>

          {c.status && (
            <Card title="Documentos assinados e sincronização" icon={<Icon name="archive" size="lg" />}>
              <FormStack>
                <p className="m-0 text-sm text-muted-foreground">
                  O PDF assinado de cada envelope concluído vai sozinho para os documentos do Orvya, no contato e no
                  processo vinculados.
                </p>
                <DescriptionList
                  inline
                  items={[
                    [
                      'Última sincronização',
                      c.lastSyncAt
                        ? `${dateTime(c.lastSyncAt)} (${relative(c.lastSyncAt)})`
                        : 'Importando os envelopes da conta…',
                    ],
                  ]}
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    icon={<Icon name="sync-alt" />}
                    loading={sync.isPending}
                    disabled={!c.connected}
                    onClick={() => sync.mutate()}
                  >
                    Sincronizar agora
                  </Button>
                  <Button
                    variant="outline"
                    icon={<Icon name="external-link" />}
                    onClick={() => navigate('/app/odsign')}
                  >
                    Ver envelopes
                  </Button>
                </div>
              </FormStack>
            </Card>
          )}
        </div>

        {c.plan && c.status && (
          <div className="min-w-0 @4xl:w-96 @4xl:shrink-0">
            <OdsignPlanCard plan={c.plan} />
          </div>
        )}
      </div>
    </div>
  );
}
