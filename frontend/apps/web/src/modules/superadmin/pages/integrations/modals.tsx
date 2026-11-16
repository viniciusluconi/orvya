import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CHARGE_PROVIDER_LABEL, chargeEnvironmentLabel } from '@orvya/shared';
import { Button, Checkbox, DescriptionList, Disclosure, EmptyState, Field, FormModal, FormRow, Modal, Pagination, RadioGroup, Select, Skeleton, Table, TextInput, useToast, type Column, COLUMN_WIDTH } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { date, dateTime } from '@/lib/format';
import { ErrorCard, TenantLink, type AdminPage } from '../../ui';
import type { Integrations, StorageView } from './shared';

const ACCOUNT_STATUS_LABEL: Record<string, string> = { ACTIVE: 'Ativo', WEBHOOK_PENDING: 'Notificações pendentes', ERROR: 'Com erro' };

export function AsaasModal({ current, onClose }: { current: Integrations['asaas']; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [environment, setEnv] = useState<'SANDBOX' | 'PRODUCTION'>(current.mode === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX');
  const [apiKey, setKey] = useState('');
  const [tokenMode, setTokenMode] = useState<'AUTO' | 'MANUAL'>('AUTO');
  const [token, setToken] = useState('');
  const m = useMutation({
    mutationFn: () => api.put<Integrations['asaas']>('/superadmin/integrations/asaas', { environment, apiKey: apiKey.trim(), webhookToken: tokenMode === 'MANUAL' ? token.trim() : null }),
    onMutate: () => toast.loading('Salvando integração Asaas…'),
    onSuccess: (r, _v, id) => {
      if (r.status === 'INCOMPLETE') toast.warning('Chave válida. Conclua as notificações automáticas no cartão da integração.', { id });
      else toast.success('Integração Asaas conectada.', { id });
      qc.invalidateQueries({ queryKey: ['sa'] });
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const tokenOk = tokenMode === 'AUTO' || (token.trim().length >= 32 && !/\s/.test(token));
  return (
    <FormModal open onClose={onClose} title="Configurar Asaas (plataforma)" confirmLabel="Salvar" loading={m.isPending} onConfirm={() => m.mutate()} disabled={(!current.keyMasked && apiKey.trim().length < 10) || (!!apiKey && apiKey.trim().length < 10) || !tokenOk}>
      <Field label="Ambiente" required>
        <RadioGroup value={environment} onChange={setEnv} options={[{ value: 'SANDBOX', label: 'Testes' }, { value: 'PRODUCTION', label: 'Produção' }]} />
      </Field>
      <Field label="Chave de API" required={!current.keyMasked} htmlFor="as-key" hint={environment === 'PRODUCTION' ? 'A chave de produção começa com $aact_prod_.' : 'A chave de testes começa com $aact_hmlg_.'}>
        <TextInput id="as-key" type="password" autoComplete="off" value={apiKey} onChange={(e) => setKey(e.target.value)} />
      </Field>
      {current.keyMasked && <p className="muted">Deixe a chave vazia para preservar a credencial atual.</p>}
      <Disclosure keepMounted title="Notificações: configuração avançada (opcional)">
      <Field label="Token das notificações">
        <RadioGroup value={tokenMode} onChange={setTokenMode} options={[{ value: 'AUTO', label: current.tokenConfigured ? 'Manter token atual' : 'Gerar token automaticamente' }, { value: 'MANUAL', label: 'Informar' }]} />
      </Field>
      {tokenMode === 'MANUAL' && (
        <Field label="Token (32–255 caracteres, sem espaços)" htmlFor="as-token" error={token && !tokenOk ? 'Mínimo 32 caracteres, sem espaços.' : null}>
          <TextInput id="as-token" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} invalid={!!token && !tokenOk} />
        </Field>
      )}
      </Disclosure>
      <p className="muted m-0">
        Todos os Super Admins serão notificados por e-mail sobre a troca da chave.
      </p>
    </FormModal>
  );
}

export function SmtpModal({ current, onClose }: { current: Integrations['smtp']; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [v, setV] = useState({
    host: current.host ?? '',
    port: String(current.port ?? 587),
    security: current.security ?? 'STARTTLS',
    user: current.user ?? '',
    password: '',
    fromName: current.fromName ?? 'Orvya',
    fromEmail: current.fromEmail ?? '',
  });
  const m = useMutation({
    mutationFn: () => api.put('/superadmin/integrations/smtp', { ...v, port: Number(v.port), user: v.user || null, password: v.password || null }),
    onMutate: () => toast.loading('Salvando e-mail de envio…'),
    onSuccess: (_r, _v, id) => {
      toast.success('E-mail de envio configurado.', { id });
      qc.invalidateQueries({ queryKey: ['sa'] });
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((o) => ({ ...o, [k]: e.target.value }));
  return (
    <FormModal open onClose={onClose} title="Configurar e-mail de envio" confirmLabel="Salvar" loading={m.isPending} onConfirm={() => m.mutate()} disabled={!v.host || !v.fromEmail} width={640}>
      <FormRow cols={3}>
        <Field label="Servidor" required htmlFor="sm-host">
          <TextInput id="sm-host" value={v.host} onChange={set('host')} />
        </Field>
      </FormRow>
      <Disclosure keepMounted title="Porta e segurança (opcional)"><FormRow>        <Field label="Porta" required htmlFor="sm-port">
          <TextInput id="sm-port" inputMode="numeric" value={v.port} onChange={set('port')} />
        </Field>
        <Field label="Segurança" htmlFor="sm-sec">
          <Select id="sm-sec" value={v.security} onChange={set('security')} options={[{ value: 'STARTTLS', label: 'STARTTLS' }, { value: 'TLS', label: 'TLS' }, { value: 'NONE', label: 'Nenhuma' }]} />
        </Field>
</FormRow></Disclosure>
      <FormRow>
        <Field label="Usuário" htmlFor="sm-user">
          <TextInput id="sm-user" value={v.user} onChange={set('user')} autoComplete="off" />
        </Field>
        <Field label="Senha" htmlFor="sm-pass" hint={current.passwordSet ? 'Deixe em branco para manter a atual.' : undefined}>
          <TextInput id="sm-pass" type="password" value={v.password} onChange={set('password')} autoComplete="new-password" />
        </Field>
      </FormRow>
      <FormRow>
        <Field label="Nome do remetente" required htmlFor="sm-fn">
          <TextInput id="sm-fn" value={v.fromName} onChange={set('fromName')} />
        </Field>
        <Field label="E-mail do remetente" required htmlFor="sm-fe">
          <TextInput id="sm-fe" type="email" value={v.fromEmail} onChange={set('fromEmail')} />
        </Field>
      </FormRow>
    </FormModal>
  );
}

export function StorageModal({ current, onClose }: { current: StorageView; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const s3 = current.source === 'db';
  const [v, setV] = useState({
    region: s3 ? current.region : 'sa-east-1',
    bucket: s3 ? current.bucket : '',
    accessKeyId: current.accessKeyId ?? '',
    secretAccessKey: '',
    endpoint: s3 ? current.endpoint ?? '' : '',
  });
  const [forcePathStyle, setPathStyle] = useState(s3 ? current.forcePathStyle : false);
  const [copyExisting, setCopy] = useState(!s3);
  const m = useMutation({
    mutationFn: () => api.put('/superadmin/integrations/storage', { ...v, endpoint: v.endpoint.trim() || null, secretAccessKey: v.secretAccessKey || null, forcePathStyle, copyExisting }),
    onMutate: () => toast.loading('Testando e salvando o Amazon S3…'),
    // A conexão foi confirmada; a cópia segue em segundo plano e aparece no cartão de armazenamento.
    onSuccess: (_r, _v, id) => {
      toast.success(copyExisting ? 'Amazon S3 conectado. A cópia dos arquivos começou e pode ser acompanhada no cartão.' : 'Amazon S3 conectado.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'integrations'] });
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((o) => ({ ...o, [k]: e.target.value }));
  const sameKey = s3 && v.accessKeyId.trim() === current.accessKeyId;
  return (
    <FormModal
      open
      onClose={onClose}
      title="Conectar Amazon S3"
     
      confirmLabel="Testar e salvar"
      loading={m.isPending}
      onConfirm={() => m.mutate()}
      disabled={!v.region.trim() || !v.bucket.trim() || !v.accessKeyId.trim() || (!sameKey && !v.secretAccessKey)}
      width={640}
    >
      <FormRow>
        <Field label="Região" required htmlFor="s3-region" hint="Ex.: sa-east-1 (São Paulo)">
          <TextInput id="s3-region" value={v.region} onChange={set('region')} />
        </Field>
        <Field label="Bucket" required htmlFor="s3-bucket">
          <TextInput id="s3-bucket" value={v.bucket} onChange={set('bucket')} autoComplete="off" />
        </Field>
      </FormRow>
      <FormRow>
        <Field label="Access Key ID" required htmlFor="s3-key">
          <TextInput id="s3-key" value={v.accessKeyId} onChange={set('accessKeyId')} autoComplete="off" />
        </Field>
        <Field label="Secret Access Key" required={!sameKey} htmlFor="s3-secret" hint={sameKey ? 'Deixe em branco para manter a atual.' : undefined}>
          <TextInput id="s3-secret" type="password" value={v.secretAccessKey} onChange={set('secretAccessKey')} autoComplete="new-password" />
        </Field>
      </FormRow>
      <Field label="Endpoint (opcional)" htmlFor="s3-endpoint" hint="Em branco para o Amazon S3. Preencha só para serviços compatíveis (ex.: Cloudflare R2, MinIO).">
        <TextInput id="s3-endpoint" value={v.endpoint} onChange={set('endpoint')} placeholder="https://s3.sa-east-1.amazonaws.com" />
      </Field>
      <Checkbox label="Usar endereço por caminho (path-style), exigido por alguns serviços compatíveis" checked={forcePathStyle} onCheckedChange={(c) => setPathStyle(c === true)} />
      <Checkbox label="Copiar para o bucket os arquivos que já estão no MinIO da instalação" checked={copyExisting} onCheckedChange={(c) => setCopy(c === true)} />
      <p className="muted m-0">
        Antes de salvar, o Orvya grava, lê e apaga um arquivo de teste no bucket. A credencial precisa de s3:PutObject, s3:GetObject, s3:DeleteObject e s3:ListBucket. Novos arquivos passam a ir para o bucket em até 10 segundos.
      </p>
    </FormModal>
  );
}

export function GoogleModal({ current, onClose }: { current: Integrations['google']; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [enabled, setEnabled] = useState(current.clientId ? current.enabled : true);
  const [clientId, setClientId] = useState(current.clientId ?? '');
  const [clientSecret, setSecret] = useState('');
  const m = useMutation({
    mutationFn: () => api.put('/superadmin/integrations/google', { enabled, clientId: clientId.trim(), clientSecret: clientSecret.trim() || null }),
    onMutate: () => toast.loading('Salvando Login com Google…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Login com Google salvo.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'integrations'] });
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const idOk = /^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId.trim());
  return (
    <FormModal open onClose={onClose} title="Configurar Login com Google" confirmLabel="Salvar" loading={m.isPending} onConfirm={() => m.mutate()} disabled={!idOk || (!current.secretMasked && !clientSecret.trim())} width={640}>
      <p className="muted m-0">
        No Google Cloud Console (APIs e serviços › Credenciais), crie um ID do cliente OAuth do tipo “Aplicativo da Web” e cadastre os endereços abaixo. Escopos usados: openid, email e profile.
      </p>
      <DescriptionList items={[
        ['URI de redirecionamento autorizado', <code className="break-all">{current.redirectUri}</code>],
        ['Origem JavaScript autorizada', <code className="break-all">{current.javascriptOrigin}</code>],
      ]} />
      <Field label="Situação" required>
        <RadioGroup value={enabled ? 'ON' : 'OFF'} onChange={(v) => setEnabled(v === 'ON')} options={[{ value: 'ON', label: 'Ativo na tela de login' }, { value: 'OFF', label: 'Desativado' }]} />
      </Field>
      <Field label="Client ID" required htmlFor="gg-id" error={clientId && !idOk ? 'O Client ID termina em .apps.googleusercontent.com.' : null}>
        <TextInput id="gg-id" autoComplete="off" value={clientId} onChange={(e) => setClientId(e.target.value)} invalid={!!clientId && !idOk} />
      </Field>
      <Field label="Client Secret" required={!current.secretMasked} htmlFor="gg-secret" hint={current.secretMasked ? 'Deixe em branco para manter o atual.' : 'Guardado cifrado; nunca é exibido novamente.'}>
        <TextInput id="gg-secret" type="password" autoComplete="new-password" value={clientSecret} onChange={(e) => setSecret(e.target.value)} />
      </Field>
    </FormModal>
  );
}


/** Credenciais do aplicativo Orvya no ODSign, geradas pelo `php artisan oauth:client` de lá (os segredos aparecem uma vez). */
export function OdsignModal({ current, onClose }: { current: Integrations['odsign']; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [enabled, setEnabled] = useState(current.clientId ? current.enabled : true);
  const [clientId, setClientId] = useState(current.clientId ?? '');
  const [clientSecret, setSecret] = useState('');
  const [eventsSecret, setEventsSecret] = useState('');
  const m = useMutation({
    mutationFn: () => api.put('/superadmin/integrations/odsign', { enabled, clientId: clientId.trim(), clientSecret: clientSecret.trim() || null, eventsSecret: eventsSecret.trim() || null }),
    onMutate: () => toast.loading('Salvando o aplicativo do ODSign…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Aplicativo do ODSign salvo.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'integrations'] });
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const idOk = /^[A-Za-z0-9]{20,64}$/.test(clientId.trim());
  return (
    <FormModal open onClose={onClose} title="Configurar o aplicativo do ODSign" confirmLabel="Salvar" loading={m.isPending} onConfirm={() => m.mutate()} disabled={!idOk || (!current.secretMasked && !clientSecret.trim())} width={640}>
      <p className="muted m-0">
        No servidor do ODSign, a equipe cadastra o aplicativo Orvya com <code>php artisan oauth:client</code>, informando os endereços abaixo. O comando mostra o client_id, o client_secret e o segredo dos eventos uma única vez.
      </p>
      <DescriptionList items={[
        ['Endereço de retorno (--redirect)', <code className="break-all">{current.redirectUri}</code>],
        ['URL dos eventos (--events-url)', <code className="break-all">{current.eventsUrl}</code>],
      ]} />
      <Field label="Situação" required>
        <RadioGroup value={enabled ? 'ON' : 'OFF'} onChange={(v) => setEnabled(v === 'ON')} options={[{ value: 'ON', label: 'Ativo para os escritórios' }, { value: 'OFF', label: 'Desativado' }]} />
      </Field>
      <Field label="Client ID" required htmlFor="ods-id" error={clientId && !idOk ? 'Copie o client_id exibido pelo php artisan oauth:client do ODSign.' : null}>
        <TextInput id="ods-id" autoComplete="off" value={clientId} onChange={(e) => setClientId(e.target.value)} invalid={!!clientId && !idOk} />
      </Field>
      <Field label="Client Secret" required={!current.secretMasked} htmlFor="ods-secret" hint={current.secretMasked ? 'Deixe em branco para manter o atual.' : 'Começa com odcs_. Guardado cifrado; nunca é exibido novamente.'}>
        <TextInput id="ods-secret" type="password" autoComplete="new-password" value={clientSecret} onChange={(e) => setSecret(e.target.value)} />
      </Field>
      <Field label="Segredo dos eventos do aplicativo" htmlFor="ods-events" hint={current.eventsSecretMasked ? 'Deixe em branco para manter o atual.' : 'Começa com whsec_. Confere a assinatura dos eventos em tempo real.'}>
        <TextInput id="ods-events" type="password" autoComplete="new-password" value={eventsSecret} onChange={(e) => setEventsSecret(e.target.value)} />
      </Field>
    </FormModal>
  );
}

interface AccountRow {
  tenant: { id: string; name: string };
  accountId: string;
  accountName: string;
  provider: 'ASAAS' | 'EFI';
  environment: string | null;
  status: string | null;
  keyMasked: string | null;
  lastEventAt: string | null;
  certificateExpiresAt?: string | null;
  syncedAt?: string | null;
}

export function TenantsAccountsModal({ provider, onClose }: { provider: 'ASAAS' | 'EFI'; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const efi = provider === 'EFI';
  const q = useQuery({ queryKey: ['sa', 'integrations', 'charge-tenants', provider, page], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<AdminPage<AccountRow>>('/superadmin/integrations/charges/tenants', { page, provider }, { signal }), placeholderData: keepPreviousData });
  const cols: Column<AccountRow>[] = [
    { key: 't', header: 'Escritório', render: (r) => <TenantLink tenant={r.tenant} tab="integrations" /> },
    { key: 'a', header: 'Conta', render: (r) => r.accountName },
    { key: 'e', header: 'Ambiente', width: COLUMN_WIDTH.short, render: (r) => (r.environment ? chargeEnvironmentLabel(r.provider, r.environment) : '—') },
    { key: 'k', header: efi ? 'Identificação' : 'Chave', render: (r) => r.keyMasked ?? '—' },
    { key: 's', header: efi ? 'Situação' : 'Notificações', render: (r) => ACCOUNT_STATUS_LABEL[r.status ?? ''] ?? r.status ?? '—' },
    { key: 'l', header: 'Último evento', width: COLUMN_WIDTH.dateTime, render: (r) => (r.lastEventAt ? dateTime(r.lastEventAt) : '—') },
    ...(efi
      ? [
          { key: 'y', header: 'Sincronizado', width: COLUMN_WIDTH.dateTime, render: (r: AccountRow) => (r.syncedAt ? dateTime(r.syncedAt) : '—') },
          { key: 'c', header: 'Certificado até', width: COLUMN_WIDTH.date, render: (r: AccountRow) => (r.certificateExpiresAt ? date(r.certificateExpiresAt) : '—') },
        ]
      : []),
  ];
  return (
    <Modal open onClose={onClose} title={`Contas ${CHARGE_PROVIDER_LABEL[provider]} dos escritórios`} width={880}>
      {q.isError ? (
        <ErrorCard error={q.error} onRetry={q.refetch} />
      ) : !q.data ? (
        <Skeleton count={4} />
      ) : q.data.total === 0 ? (
        <EmptyState compact illustration="integrations" title="Nenhuma conta credenciada" />
      ) : (
        <>
          <Table caption="Contas dos escritórios" columns={cols} rows={q.data.data} rowKey={(r) => r.accountId} />
          <Pagination page={page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
        </>
      )}
    </Modal>
  );
}

/** Token aleatório para o webhook do SMS+: o mesmo valor vai no painel do SMS+ (API & Integrações). */
const randomWebhookToken = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');

export function SmsModal({ current, onClose }: { current: Integrations['sms']; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [enabled, setEnabled] = useState(current.configured ? current.enabled : true);
  const [apiToken, setApiToken] = useState('');
  const [webhookToken, setWebhookToken] = useState('');
  const m = useMutation({
    mutationFn: () => api.put('/superadmin/integrations/sms', { enabled, apiToken: apiToken.trim() || null, webhookToken: webhookToken.trim() || null }),
    onMutate: () => toast.loading('Salvando o SMS+…'),
    onSuccess: (_r, _v, id) => {
      toast.success(enabled ? 'SMS+ salvo e ligado.' : 'SMS+ salvo.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'integrations'] });
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const webhookOk = !webhookToken.trim() || (webhookToken.trim().length >= 16 && !/\s/.test(webhookToken.trim()));
  const missing = (!current.tokenMasked && !apiToken.trim()) || (!current.webhookTokenMasked && !webhookToken.trim());
  return (
    <FormModal open onClose={onClose} title="Configurar SMS+" confirmLabel="Salvar" loading={m.isPending} onConfirm={() => m.mutate()} disabled={missing || !webhookOk} width={640}>
      <p className="muted m-0">
        No painel do SMS+, gere o token da API em Configurações › API e cadastre, em API &amp; Integrações, o endereço do webhook abaixo com o mesmo token do webhook informado aqui. Tokens que começam com sbx_ são do ambiente de homologação.
      </p>
      <DescriptionList items={[['Endereço do webhook', <code className="break-all">{current.webhookUrl}</code>]]} />
      <Field label="Situação" required>
        <RadioGroup value={enabled ? 'ON' : 'OFF'} onChange={(v) => setEnabled(v === 'ON')} options={[{ value: 'ON', label: 'Ligado: exige a confirmação do celular' }, { value: 'OFF', label: 'Desligado' }]} />
      </Field>
      <Field label="Token da API" required={!current.tokenMasked} htmlFor="sms-token" hint={current.tokenMasked ? `Atual: ${current.tokenMasked}. Deixe em branco para manter.` : 'Guardado cifrado; nunca é exibido novamente.'}>
        <TextInput id="sms-token" type="password" autoComplete="new-password" value={apiToken} onChange={(e) => setApiToken(e.target.value)} />
      </Field>
      <Field
        label="Token do webhook"
        required={!current.webhookTokenMasked}
        htmlFor="sms-webhook-token"
        error={webhookOk ? null : 'Use ao menos 16 caracteres, sem espaços.'}
        hint={current.webhookTokenMasked ? `Atual: ${current.webhookTokenMasked}. Deixe em branco para manter.` : 'O SMS+ envia este token em Authorization: Bearer; copie-o antes de salvar.'}
        labelExtra={<Button variant="link" size="inline" className="text-xs" onClick={() => setWebhookToken(randomWebhookToken())}>Gerar token</Button>}
      >
        <TextInput id="sms-webhook-token" autoComplete="off" value={webhookToken} onChange={(e) => setWebhookToken(e.target.value)} invalid={!webhookOk} />
      </Field>
      {enabled && <p className="m-0 text-sm text-muted-foreground">Ao salvar ligado, o token é testado no SMS+ (consulta de saldo) e todos os usuários do aplicativo passam a confirmar o celular por SMS.</p>}
    </FormModal>
  );
}
