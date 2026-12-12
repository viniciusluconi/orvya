import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Button,
  COLUMN_WIDTH,
  EmptyState,
  Icon,
  RowMenu,
  Skeleton,
  Table,
  Tooltip,
  useConfirm,
  useToast,
  type Column,
} from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard } from '../ui';

/** Diagnóstico dos aparelhos do usuário (push do app do iPhone e do Android), no método do Chatwoot (user_diagnostics). */
interface PushDeviceRow {
  id: string;
  platform: 'IOS' | 'ANDROID';
  environment: 'production' | 'sandbox';
  appVersion: string | null;
  tokenTail: string;
  createdAt: string;
  lastSeenAt: string;
  session: {
    id: string;
    state: 'active' | 'expired' | 'revoked' | 'none';
    tenantName: string | null;
    lastSeenAt: string;
    impersonation: boolean;
  } | null;
}
interface DevicesResponse {
  providers: { apns: boolean; fcm: boolean };
  devices: PushDeviceRow[];
}
interface TestResponse {
  ok: number;
  failed: number;
  results: { deviceId: string; ok: boolean; message: string }[];
}
type TestResult = { ok: boolean; message: string; at: Date };

const SESSION_STATE: Record<string, { label: string; className: string }> = {
  active: { label: 'Sessão ativa', className: 'text-success' },
  expired: { label: 'Sessão expirada', className: 'text-warning' },
  revoked: { label: 'Sessão encerrada', className: 'text-muted-foreground' },
  none: { label: 'Sem sessão', className: 'text-muted-foreground' },
};

function AppleMark() {
  // Marca da Apple (preenchida), no tamanho do ícone `sm`.
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
      <path d="M16.37 12.6c-.02-2.2 1.8-3.26 1.88-3.31-1.03-1.5-2.62-1.7-3.18-1.73-1.35-.14-2.64.8-3.33.8-.69 0-1.75-.78-2.88-.76-1.48.02-2.85.86-3.61 2.19-1.54 2.67-.39 6.62 1.11 8.79.73 1.06 1.6 2.25 2.75 2.2 1.1-.04 1.52-.71 2.85-.71 1.33 0 1.71.71 2.88.69 1.19-.02 1.94-1.08 2.67-2.14.84-1.23 1.19-2.42 1.21-2.48-.03-.01-2.32-.89-2.35-3.54ZM14.18 6.13c.61-.74 1.02-1.76.91-2.78-.88.04-1.94.59-2.57 1.32-.56.65-1.06 1.69-.93 2.69.98.08 1.98-.5 2.59-1.23Z" />
    </svg>
  );
}

function ProviderBadge({ label, on }: { label: string; on: boolean }) {
  return (
    <Badge tone={on ? 'success' : 'neutral'}>
      {label} {on ? 'configurado' : 'não configurado'}
    </Badge>
  );
}

export function UserDevicesTab({ userId, canManage }: { userId: string; canManage: boolean }) {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const key = ['sa', 'user', userId, 'devices'];
  const [tests, setTests] = useState<Record<string, TestResult>>({});
  const q = useQuery({
    queryKey: key,
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<DevicesResponse>(`/superadmin/users/${userId}/devices`, undefined, { signal }),
  });
  const test = useMutation({
    mutationFn: (deviceId: string | null) =>
      api.post<TestResponse>(`/superadmin/users/${userId}/devices/test`, { deviceId }),
    onMutate: (deviceId) =>
      toast.loading(
        deviceId ? 'Enviando notificação de teste…' : 'Enviando notificação de teste aos aparelhos…',
      ),
    onSuccess: (r, _v, toastId) => {
      const at = new Date();
      setTests((prev) => ({
        ...prev,
        ...Object.fromEntries(r.results.map((x) => [x.deviceId, { ok: x.ok, message: x.message, at }])),
      }));
      if (r.failed === 0)
        toast.success(
          r.ok === 1
            ? 'Teste aceito pelo provedor. Confira o aparelho.'
            : `Teste aceito em ${r.ok} aparelhos. Confira os aparelhos.`,
          { id: toastId },
        );
      else if (r.ok === 0)
        toast.error(
          r.results.length === 1
            ? r.results[0].message
            : 'O provedor recusou o teste nos aparelhos. Veja a coluna Último teste.',
          { id: toastId },
        );
      else
        toast.warning(
          `Teste aceito em ${r.ok} e recusado em ${r.failed} aparelhos. Veja a coluna Último teste.`,
          { id: toastId },
        );
    },
    onError: (e, _v, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });
  const remove = useMutation({
    mutationFn: (deviceId: string) => api.del(`/superadmin/users/${userId}/devices/${deviceId}`),
    onMutate: () => toast.loading('Removendo aparelho…'),
    onSuccess: (_r, _v, toastId) => {
      toast.success('Aparelho removido do push.', { id: toastId });
      qc.invalidateQueries({ queryKey: key });
    },
    onError: (e, _v, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });

  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  if (!d) return <Skeleton count={4} height={20} />;

  const cols: Column<PushDeviceRow>[] = [
    {
      key: 'device',
      header: 'Aparelho',
      width: COLUMN_WIDTH.secondary,
      render: (r) => (
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-foreground">
            {r.platform === 'IOS' ? <AppleMark /> : <Icon name="mobile" />}
          </span>
          <div className="min-w-0">
            <div className="font-medium">{r.platform === 'IOS' ? 'iPhone' : 'Android'}</div>
            <div className="whitespace-nowrap text-xs text-muted-foreground">
              {r.appVersion ? `App ${r.appVersion}` : 'Versão não informada'}
            </div>
            <Tooltip content={`Registrado em ${dateTime(r.createdAt)}`}>
              <div className="whitespace-nowrap text-xs text-muted-foreground">token {r.tokenTail}</div>
            </Tooltip>
          </div>
        </div>
      ),
    },
    {
      key: 'env',
      header: 'Ambiente',
      width: COLUMN_WIDTH.short,
      render: (r) => (
        <Badge tone={r.environment === 'production' ? 'info' : 'caution'}>
          {r.environment === 'production' ? 'Produção' : 'Sandbox'}
        </Badge>
      ),
    },
    {
      key: 'seen',
      header: 'Último uso',
      width: COLUMN_WIDTH.dateTime,
      render: (r) => dateTime(r.lastSeenAt),
    },
    {
      key: 'session',
      header: 'Sessão',
      render: (r) => {
        const s = SESSION_STATE[r.session?.state ?? 'none'];
        return (
          <div>
            <div>{r.session?.tenantName ?? '—'}</div>
            <div className={`text-xs ${s.className}`}>
              {s.label}
              {r.session?.impersonation ? ' · atendimento' : ''}
            </div>
          </div>
        );
      },
    },
    {
      key: 'test',
      header: 'Último teste',
      render: (r) => {
        const t = tests[r.id];
        if (!t) return <span className="text-muted-foreground">—</span>;
        return (
          <div>
            <span className={`inline-flex items-center gap-1 ${t.ok ? 'text-success' : 'text-destructive'}`}>
              <Icon name={t.ok ? 'check' : 'exclamation-circle'} size="xs" />
              {t.message}
            </span>
            <div className="text-xs text-muted-foreground">{dateTime(t.at.toISOString())}</div>
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <ProviderBadge label="APNs" on={d.providers.apns} />
          <ProviderBadge label="FCM" on={d.providers.fcm} />
          <span>
            {d.devices.length === 1 ? '1 aparelho' : `${d.devices.length.toLocaleString('pt-BR')} aparelhos`}{' '}
            · recebem os avisos do escritório
          </span>
        </div>
        {canManage && d.devices.length > 1 && (
          <Button
            variant="outline"
            size="sm"
            icon={<Icon name="paper-plane" />}
            loading={test.isPending && test.variables === null}
            disabled={test.isPending}
            onClick={() => test.mutate(null)}
          >
            Enviar teste a todos
          </Button>
        )}
      </div>
      {d.devices.length ? (
        <Table
          caption="Aparelhos com notificações push"
          columns={cols}
          rows={d.devices}
          rowKey={(r) => r.id}
          actionsVisibility="always"
          actions={(r) =>
            canManage ? (
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <Button variant="link" size="sm" disabled={test.isPending} onClick={() => test.mutate(r.id)}>
                  Enviar teste
                </Button>
                <RowMenu
                  label="Mais ações"
                  items={[
                    {
                      label: 'Remover aparelho',
                      danger: true,
                      disabled: remove.isPending,
                      onClick: async () => {
                        if (
                          await confirm({
                            title: 'Remover aparelho?',
                            message: `O ${r.platform === 'IOS' ? 'iPhone' : 'Android'} deixa de receber notificações até o app registrá-lo de novo (ao abrir com a sessão ativa).`,
                            confirmLabel: 'Remover',
                            danger: true,
                          })
                        )
                          remove.mutate(r.id);
                      },
                    },
                  ]}
                />
              </span>
            ) : null
          }
        />
      ) : (
        <EmptyState
          compact
          illustration="devices"
          title="Nenhum aparelho registrado"
          description="O aparelho aparece aqui quando a pessoa entra no app do iPhone ou do Android e permite as notificações."
        />
      )}
      {d.devices.length > 0 && (
        <p className="m-0 text-xs text-muted-foreground">
          O teste chega com o título “Teste do Orvya”. No Android, o app mostra o texto genérico de aviso do
          escritório. “Aceito” quer dizer que o provedor recebeu; a entrega depende do aparelho estar ligado e
          com as notificações permitidas.
        </p>
      )}
    </div>
  );
}
