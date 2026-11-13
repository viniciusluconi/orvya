import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  BackLink, Badge, Banner, Button, Card, DescriptionList, Field, FormStack, Icon, PageHeader, PasswordInput, Spinner, Switch, TextInput,
  useConfirm, useToast,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { ApiError, api, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { copyText } from '@/lib/clipboard';
import { dateTime, relative } from '@/lib/format';
import { CONNECTION_KEY, ODSIGN_KEY, useOdsignConnection, type OdsignConnection } from './api';
import { OdsignAppLink } from './parts';

const EVENT_LABEL: Record<string, string> = {
  'test.ping': 'teste do botão Testar', 'envelope.sent': 'envelope enviado', 'envelope.delivered': 'envelope aberto', 'envelope.completed': 'envelope concluído',
  'envelope.declined': 'envelope recusado', 'envelope.voided': 'envelope anulado', 'recipient.sent': 'convite enviado', 'recipient.delivered': 'destinatário abriu',
  'recipient.signed': 'destinatário assinou', 'recipient.declined': 'destinatário recusou',
};

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary-soft-foreground">{n}</span>
      <span className="min-w-0 flex-1 pt-0.5">{children}</span>
    </li>
  );
}

/** ODSign › Configurações: conexão da conta do escritório (administradores), webhook e preferências da integração. */
export default function OdsignSettingsPage() {
  const connection = useOdsignConnection();
  return (
    <>
      <PageHeader
        title="Configurações do ODSign"
        subtitle={connection.data?.canManage === false ? undefined : 'Conecte a conta ODSign do escritório para enviar documentos para assinatura e receber os eventos em tempo real.'}
        back={<BackLink to="/app/odsign" label="ODSign" />}
      />
      <OdsignSettings />
    </>
  );
}

/** Conta, webhook e preferências do ODSign, sem cabeçalho: na página do módulo e em Configurações › Integrações. */
export function OdsignSettings() {
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const refreshMe = useRefreshMe();
  const connection = useOdsignConnection();
  const [token, setToken] = useState('');
  const [secret, setSecret] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const apply = (data: OdsignConnection) => {
    qc.setQueryData(CONNECTION_KEY, data);
    qc.invalidateQueries({ queryKey: ODSIGN_KEY });
  };
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.put<OdsignConnection>('/odsign/connection', body),
    onSuccess: (data, body) => {
      apply(data);
      setErrors({});
      if ('apiToken' in body) { setToken(''); void refreshMe(); }
      if ('webhookSecret' in body) setSecret('');
      toast.success('apiToken' in body
        ? (data.accountTotal ?? 0) === 1 ? 'ODSign conectado: o token alcança 1 envelope.' : `ODSign conectado: o token alcança ${data.accountTotal ?? 0} envelopes.`
        : 'webhookSecret' in body ? 'Segredo do webhook salvo. Clique em Testar no ODSign para conferir.' : 'Preferência salva.');
    },
    onError: (e) => {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(errorMessage(e));
    },
  });
  const test = useMutation({
    mutationFn: () => api.post<OdsignConnection>('/odsign/connection/test'),
    onSuccess: (data) => { apply(data); toast.success(data.message ?? 'Conexão confirmada.'); },
    onError: (e) => { void connection.refetch(); toast.error(errorMessage(e)); },
  });
  const rotate = useMutation({
    mutationFn: () => api.post<OdsignConnection>('/odsign/connection/webhook-url'),
    onSuccess: (data) => { apply(data); toast.success('Nova URL gerada. Atualize o webhook no ODSign: a anterior deixou de funcionar.'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const sync = useMutation({
    mutationFn: () => api.post<{ imported: number; updated: number }>('/odsign/sync'),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ODSIGN_KEY }); toast.success(`Sincronizado: ${r.imported} novo(s) e ${r.updated} alterado(s).`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const disconnect = useMutation({
    mutationFn: () => api.del('/odsign/connection'),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ODSIGN_KEY }); void refreshMe(); toast.success('Conta ODSign desconectada. Os envelopes e os vínculos continuam no Orvya.'); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (connection.isLoading) return <Spinner />;
  if (connection.isError || !connection.data) return <ErrorCard error={connection.error} onRetry={() => connection.refetch()} />;
  const c = connection.data;

  if (!c.canManage) {
    return (
      <Banner tone="info" title="Só administradores do escritório configuram a integração">
        {c.connected ? 'A conta ODSign do escritório está conectada.' : 'Peça a um administrador para conectar a conta ODSign do escritório.'}
      </Banner>
    );
  }

  const status = !c.connected
    ? <Badge tone="neutral">Não conectada</Badge>
    : c.status === 'INVALID' ? <Badge tone="danger">Token recusado pelo ODSign</Badge> : <Badge tone="success">Conectada</Badge>;

  return (
      <div className="flex max-w-[960px] flex-col gap-6">
        <Card title="Conta ODSign" icon={<Icon name="key" size="lg" />} action={status}>
          <FormStack>
            {c.connected && (
              <DescriptionList inline items={[
                ['Token', `ods_••••${c.tokenLast4 ?? ''}`],
                ['Envelopes que o token alcança', c.accountTotal ?? '—'],
                ['Última conferência', c.lastCheckedAt ? dateTime(c.lastCheckedAt) : '—'],
                ['Conectada em', c.connectedAt ? dateTime(c.connectedAt) : '—'],
              ]} />
            )}
            {c.lastError && <Banner tone="danger" title="O ODSign recusou o token">{c.lastError}</Banner>}
            <Field
              label={c.connected ? 'Trocar o token da API' : 'Token da API'}
              required={!c.connected}
              error={errors.apiToken}
              hint="No ODSign, um administrador cria o token em Configurações › API, aba Tokens (Novo token). Use um usuário administrador dedicado à integração: assim o Orvya vê todos os envelopes da conta, e a saída de uma pessoa não interrompe a integração."
            >
              <PasswordInput value={token} autoComplete="off" placeholder="ods_…" onChange={(e) => { setToken(e.target.value); setErrors({}); }} />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button icon={<Icon name="key" />} loading={save.isPending && 'apiToken' in (save.variables ?? {})} disabled={!token.trim()} onClick={() => save.mutate({ apiToken: token.trim() })}>
                {c.connected ? 'Salvar novo token' : 'Conectar'}
              </Button>
              {c.connected && <Button variant="outline" icon={<Icon name="refresh" />} loading={test.isPending} onClick={() => test.mutate()}>Testar conexão</Button>}
              {c.connected && (
                <Button
                  variant="destructive"
                  loading={disconnect.isPending}
                  onClick={async () => {
                    if (await confirm({ title: 'Desconectar o ODSign?', message: 'Envios, downloads e webhooks param até um novo token ser conectado. Os envelopes já espelhados e os vínculos com contatos e processos continuam no Orvya. Revogue o token também no ODSign, se ele não for mais usado.', danger: true, confirmLabel: 'Desconectar' })) disconnect.mutate();
                  }}
                >
                  Desconectar
                </Button>
              )}
            </div>
            <p className="m-0 text-xs text-muted-foreground">O token fica cifrado no Orvya e só é usado pelo servidor; ele nunca vai para o navegador. <OdsignAppLink url="https://docs.odsign.com.br/integracoes/token-de-api">Como criar o token</OdsignAppLink></p>
          </FormStack>
        </Card>

        {c.connected && (
          <Card title="Webhook (eventos em tempo real)" icon={<Icon name="webhook" size="lg" />} action={c.webhookSecretConfigured ? <Badge tone="success">Segredo cadastrado</Badge> : <Badge tone="warning">Falta o segredo</Badge>}>
            <FormStack>
              <p className="m-0 text-sm text-muted-foreground">Com o webhook, cada envio, abertura, assinatura, recusa, anulação e conclusão chega ao Orvya na hora; sem ele, a lista é conferida a cada 30 minutos.</p>
              <ol className="m-0 flex list-none flex-col gap-3 p-0 text-sm">
                <Step n={1}>No ODSign, abra Configurações › API, aba Webhooks, e clique em Novo webhook.</Step>
                <Step n={2}>
                  <span className="flex flex-col gap-2">
                    Em URL, cole o endereço do Orvya:
                    <span className="flex min-w-0 gap-2">
                      <TextInput aria-label="URL do webhook" readOnly value={c.webhookUrl ?? ''} className="min-w-0 flex-1 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
                      <Button variant="outline" icon={<Icon name="content_copy" />} onClick={() => void copyText(c.webhookUrl ?? '', toast, 'URL do webhook copiada.')}>Copiar</Button>
                    </span>
                  </span>
                </Step>
                <Step n={3}>Em Eventos, marque todos os eventos dos grupos Envelope e Destinatário e clique em Salvar.</Step>
                <Step n={4}>
                  <span className="flex flex-col gap-2">
                    No aviso “Copie o segredo do webhook agora”, copie o segredo (começa com whsec_) e cole aqui:
                    <span className="flex min-w-0 flex-wrap gap-2">
                      <Field label="Segredo do webhook" error={errors.webhookSecret} className="min-w-0 flex-1">
                        <PasswordInput value={secret} autoComplete="off" placeholder={c.webhookSecretConfigured ? 'whsec_•••••• (manter o atual)' : 'whsec_…'} onChange={(e) => { setSecret(e.target.value); setErrors({}); }} />
                      </Field>
                      <Button className="self-end" loading={save.isPending && 'webhookSecret' in (save.variables ?? {})} disabled={!secret.trim()} onClick={() => save.mutate({ webhookSecret: secret.trim() })}>Salvar segredo</Button>
                    </span>
                  </span>
                </Step>
                <Step n={5}>No cartão do webhook, clique em Testar: deve aparecer “Teste entregue (HTTP 200).”</Step>
              </ol>
              <DescriptionList inline items={[
                ['Último evento recebido', c.lastWebhookAt ? `${EVENT_LABEL[c.lastWebhookEvent ?? ''] ?? c.lastWebhookEvent} · ${relative(c.lastWebhookAt)}` : 'Nenhum ainda'],
              ]} />
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  icon={<Icon name="refresh" />}
                  loading={rotate.isPending}
                  onClick={async () => {
                    if (await confirm({ title: 'Gerar outra URL do webhook?', message: 'A URL atual deixa de funcionar na hora: atualize o webhook no ODSign com a nova URL.', confirmLabel: 'Gerar nova URL' })) rotate.mutate();
                  }}
                >
                  Gerar nova URL
                </Button>
                <OdsignAppLink url="https://docs.odsign.com.br/integracoes/webhooks">Webhooks de saída na central de ajuda</OdsignAppLink>
              </div>
            </FormStack>
          </Card>
        )}

        {c.connected && (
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
                <Button variant="outline" icon={<Icon name="refresh" />} loading={sync.isPending} onClick={() => sync.mutate()}>Sincronizar agora</Button>
                <Button variant="outline" icon={<Icon name="open_in_new" />} onClick={() => navigate('/app/odsign')}>Ver envelopes</Button>
              </div>
            </FormStack>
          </Card>
        )}
      </div>
  );
}
