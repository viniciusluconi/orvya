import { useEffect, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  BackLink, Badge, Banner, Button, Card, DescriptionList, FormStack, Icon, PageHeader, Spinner, Switch, useConfirm, useToast,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { date, dateTime, relative } from '@/lib/format';
import { CONNECTION_KEY, ODSIGN_KEY, useOdsignConnection, type OdsignConnection, type OdsignPlan, type PlanUsage } from './api';
import { OdsignConnectButton, OdsignConnectCta } from './ConnectButton';
import { OdsignSymbol } from './OdsignSymbol';
import { OdsignAppLink } from './parts';
import { useOdsignConnect } from './useOdsignConnect';

const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = { ACTIVE: 'success', ACCOUNT_INACTIVE: 'warning', RECONNECT_REQUIRED: 'danger', REVOKED: 'danger' };

/** ODSign › Configurações: conexão da conta do escritório (administradores), plano do ODSign e preferências. */
export default function OdsignSettingsPage() {
  const connection = useOdsignConnection(true, true);
  return (
    <>
      <PageHeader
        title="Configurações do ODSign"
        subtitle={connection.data?.canManage === false ? undefined : 'Conecte a conta ODSign do escritório para enviar documentos para assinatura e receber os eventos em tempo real.'}
        back={<BackLink to="/app/odsign" label="Assinaturas eletrônicas" />}
      />
      <OdsignSettings />
    </>
  );
}

/** Uso do mês com barra: ilimitado, não incluído ou "x de y". */
function UsageRow({ label, usage }: { label: string; usage: PlanUsage | undefined }) {
  if (!usage) return null;
  const limited = usage.limit !== null && usage.limit > 0;
  const pct = limited ? Math.min(100, Math.round((usage.used / (usage.limit as number)) * 100)) : 0;
  const text = usage.limit === null ? `${usage.used} no mês · ilimitado` : usage.limit === 0 ? 'Não incluído no plano' : `${usage.used} de ${usage.limit} no mês`;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-between gap-3 text-sm"><span>{label}</span><span className="text-muted-foreground">{text}</span></div>
      {limited && (
        <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={label} aria-valuenow={usage.used} aria-valuemin={0} aria-valuemax={usage.limit as number}>
          <div className={pct >= 90 ? 'h-full bg-warning' : 'h-full bg-primary'} style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

/** Formas de envio e de autenticação no plano do ODSign, com o motivo das indisponíveis. */
function Availabilities({ title, items }: { title: string; items: OdsignPlan['capabilities']['channels'] }) {
  if (!items?.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <p className="m-0 text-sm font-medium">{title}</p>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
        {items.map((a) => (
          <li key={a.key} className="flex items-start gap-2">
            <Icon name={a.available ? 'check_circle' : 'block'} className={a.available ? 'text-success' : 'text-muted-foreground'} />
            <span>{a.label}{!a.available && a.reason && <span className="text-muted-foreground"> · {a.reason}</span>}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Plano da conta ODSign conectada: só para mostrar e orientar (quem decide no envio é o ODSign). */
export function OdsignPlanCard({ plan }: { plan: OdsignPlan }) {
  const p = plan.plan;
  const situation = p.until ? `${p.status_label} até ${date(p.until)}` : p.status_label;
  return (
    <Card title="Plano no ODSign" icon={<Icon name="receipt_long" size="lg" />} action={<Badge tone={['active', 'free', 'trial'].includes(p.status) ? 'success' : 'warning'}>{situation}</Badge>}>
      <FormStack>
        <p className="m-0 text-sm">Plano <strong>{p.name ?? '—'}</strong>{p.free ? ' (gratuito)' : ''}{plan.fetchedAt ? <span className="text-muted-foreground"> · lido do ODSign {relative(plan.fetchedAt)}</span> : null}</p>
        <div className="flex flex-col gap-3">
          <UsageRow label="Envelopes" usage={plan.usage.envelopes} />
          <UsageRow label="Envios por WhatsApp" usage={plan.usage.whatsapp} />
          <UsageRow label="Envios por SMS" usage={plan.usage.sms} />
        </div>
        <Availabilities title="Formas de envio" items={plan.capabilities.channels} />
        <Availabilities title="Formas de autenticação" items={plan.capabilities.auth_methods} />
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
    setParams((p) => { const n = new URLSearchParams(p); n.delete('tentativa'); return n; }, { replace: true });
  }, [attemptParam]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = (data: OdsignConnection) => {
    qc.setQueryData(CONNECTION_KEY, data);
    void qc.invalidateQueries({ queryKey: ODSIGN_KEY });
  };
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.put<OdsignConnection>('/odsign/connection', body),
    onSuccess: (data) => { apply(data); toast.success('Preferência salva.'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const refresh = useMutation({
    mutationFn: () => api.post<OdsignConnection>('/odsign/connection/test'),
    onSuccess: (data) => { apply(data); toast.success(data.message ?? 'Dados atualizados.'); },
    onError: (e) => { void connection.refetch(); toast.error(errorMessage(e)); },
  });
  const sync = useMutation({
    mutationFn: () => api.post<{ imported: number; updated: number }>('/odsign/sync'),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ODSIGN_KEY }); toast.success(`Sincronizado: ${r.imported} novo(s) e ${r.updated} alterado(s).`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const disconnect = useMutation({
    mutationFn: () => api.del<OdsignConnection>('/odsign/connection'),
    onSuccess: (data) => {
      void qc.invalidateQueries({ queryKey: ODSIGN_KEY });
      void refreshMe();
      toast.success(data?.revokedOnOdsign === false
        ? 'ODSign desconectado no Orvya. O ODSign não respondeu: confira em Configurações › API › Aplicativos conectados, no ODSign.'
        : 'ODSign desconectado. Os envelopes e os vínculos continuam no Orvya.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (connection.isLoading) return <Spinner />;
  if (connection.isError || !connection.data) return <ErrorCard error={connection.error} onRetry={() => connection.refetch()} />;
  const c = connection.data;

  if (!c.canManage) {
    return (
      <Banner tone="info" title="Só administradores do escritório configuram a integração">
        {c.connected ? `A conta ODSign ${c.account?.name ?? ''} está conectada.` : 'Peça a um administrador para conectar a conta ODSign do escritório.'}
      </Banner>
    );
  }

  const start = (mode: 'connect' | 'signup' | 'switch') => void connect.start(mode);
  const status: ReactNode = c.status
    ? <Badge tone={STATUS_TONE[c.status] ?? 'neutral'}>{c.statusLabel}</Badge>
    : <Badge tone="neutral">Não conectada</Badge>;
  const stopped = c.status && c.status !== 'ACTIVE';

  return (
      <div className="flex max-w-[960px] flex-col gap-6">
        {connect.dialogs}
        <Card title="Conta ODSign" icon={<OdsignSymbol className="size-6" />} action={status}>
          <FormStack>
            {!c.status && <div className="flex justify-center py-2"><OdsignConnectCta start={start} busy={connect.busy} available={c.oauthAvailable} /></div>}
            {c.status && (
              <DescriptionList inline items={[
                ['Conta', c.account?.name ?? '—'],
                ['Conectada como', c.connectedAs ? `${c.connectedAs.name}${c.connectedAs.roleLabel ? ` · ${c.connectedAs.roleLabel}` : ''}` : '—'],
                ['Conectada por', c.connectedBy ? `${c.connectedBy.name}${c.connectedAt ? ` em ${dateTime(c.connectedAt)}` : ''}` : '—'],
                ['Última conferência', c.lastCheckedAt ? dateTime(c.lastCheckedAt) : '—'],
              ]} />
            )}
            {stopped && (
              <Banner tone={c.status === 'ACCOUNT_INACTIVE' ? 'warning' : 'danger'} title={c.status === 'ACCOUNT_INACTIVE' ? 'A conta está parada no ODSign' : c.status === 'REVOKED' ? 'Desconectada pelo ODSign' : 'Reconecte o ODSign'}>
                {c.reason ?? c.lastError ?? (c.status === 'ACCOUNT_INACTIVE' ? 'Envios e downloads voltam sozinhos quando a conta for reativada no ODSign.' : 'Conecte de novo com o botão Conectar com ODSign. Os envelopes e os vínculos continuam no Orvya.')}
              </Banner>
            )}
            {c.status && (
              <div className="flex flex-wrap gap-2">
                {(c.status === 'RECONNECT_REQUIRED' || c.status === 'REVOKED') && (
                  <OdsignConnectButton size="sm" busy={connect.busy} disabled={!c.oauthAvailable} onClick={() => start('connect')} />
                )}
                {c.connected && <Button variant="outline" icon={<Icon name="refresh" />} loading={refresh.isPending} onClick={() => refresh.mutate()}>Atualizar dados</Button>}
                {c.connected && <Button variant="outline" icon={<Icon name="swap_horiz" />} disabled={connect.busy || !c.oauthAvailable} onClick={() => start('switch')}>Trocar de conta</Button>}
                <Button
                  variant="destructive"
                  loading={disconnect.isPending}
                  onClick={async () => {
                    if (await confirm({ title: 'Desconectar o ODSign?', message: 'O Orvya para de enviar e de acompanhar envelopes e a conexão é desfeita também no ODSign. Os envelopes já espelhados, os vínculos com contatos e processos e as preferências continuam no Orvya.', danger: true, confirmLabel: 'Desconectar' })) disconnect.mutate();
                  }}
                >
                  Desconectar
                </Button>
              </div>
            )}
            <p className="m-0 text-xs text-muted-foreground">O acesso fica cifrado no Orvya e só é usado pelo servidor; nenhum token vai para o navegador. No ODSign, a conexão aparece em Configurações › API › Aplicativos conectados.</p>
          </FormStack>
        </Card>

        {c.plan && c.status && <OdsignPlanCard plan={c.plan} />}

        {c.status && (
          <Card title="Documentos assinados e sincronização" icon={<Icon name="archive" size="lg" />}>
            <FormStack>
              <Switch
                checked={c.autoArchive}
                disabled={save.isPending}
                onChange={(v) => save.mutate({ autoArchive: v })}
                label="Guardar automaticamente nos documentos do Orvya o PDF assinado dos envelopes vinculados a um contato ou processo"
              />
              <p className="m-0 text-xs text-muted-foreground">O documento entra em Documentos, vinculado ao contato e ao processo do envelope, e conta no armazenamento do plano. Cada envelope pode mudar essa escolha.</p>
              <DescriptionList inline items={[['Última sincronização', c.lastSyncAt ? `${dateTime(c.lastSyncAt)} (${relative(c.lastSyncAt)})` : 'Importando os envelopes da conta…']]} />
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" icon={<Icon name="refresh" />} loading={sync.isPending} disabled={!c.connected} onClick={() => sync.mutate()}>Sincronizar agora</Button>
                <Button variant="outline" icon={<Icon name="open_in_new" />} onClick={() => navigate('/app/odsign')}>Ver envelopes</Button>
              </div>
            </FormStack>
          </Card>
        )}
      </div>
  );
}
