import { useEffect, useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Banner, Button, Card, Checkbox, EmptyState, Field, FormRow, PasswordInput, RadioGroup, Segmented, Select, Skeleton, Switch, Table, CalendarInput, Textarea, TextInput, useToast, COLUMN_WIDTH } from '@orvya/ui';
import { formatBRL } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';

type EventKey = 'cadastro' | 'teste_iniciado' | 'processos_importados' | 'publicacao_tratada' | 'pagamento_1' | 'renovacao';
interface Destination { enabled: boolean; names: Record<EventKey, string>; events: EventKey[] }
interface FileDestination extends Destination { fileUser: string; hasFilePassword: boolean }
interface GoogleTest { ok: boolean; at: string; results: { event: EventKey; action: string; ok: boolean; message: string }[] }
interface GoogleDestination extends FileDestination {
  mode: 'FILE' | 'API';
  customerId: string;
  loginCustomerId: string;
  authType: 'SERVICE_ACCOUNT' | 'OAUTH';
  serviceAccountEmail: string;
  hasServiceAccount: boolean;
  oauthClientId: string;
  hasOauthClientSecret: boolean;
  hasOauthRefreshToken: boolean;
  actions: Partial<Record<EventKey, string>>;
  userData: boolean;
  consent: '' | 'GRANTED' | 'DENIED';
  apiReady: boolean;
  lastTest: GoogleTest | null;
}
interface MetaDestination extends Destination { datasetId: string; hasToken: boolean; testEventCode: string; onlyAdClicks: boolean }
export interface ConversionSettingsView {
  policyPublishedAt: string | null;
  google: GoogleDestination;
  microsoft: FileDestination;
  meta: MetaDestination;
  events: Record<EventKey, string>;
}
interface Outbound {
  id: string; tenant: { id: string; name: string | null }; event: EventKey; destination: string; valueCents: number | null; occurredAt: string;
  status: string; attempts: number; lastResponse: string | null; nextAttemptAt?: string | null; confirmedAt?: string | null;
}
interface OutboxSummary { byDestination: Record<string, Record<string, number>>; dueNow: number; failedLastWeek: number; googleMode: 'FILE' | 'API'; googleApiEnabled: boolean }
type OutboxFilter = 'all' | 'pending' | 'errors';

const STATUS: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'info' }> = {
  PENDING: { label: 'Na fila', tone: 'info' }, SENT: { label: 'Enviada', tone: 'info' }, CONFIRMED: { label: 'Confirmada', tone: 'success' }, FAILED: { label: 'Falhou', tone: 'danger' },
  EXPIRED: { label: 'Fora da janela', tone: 'neutral' }, DISABLED: { label: 'Destino desligado', tone: 'neutral' }, EXCLUDED: { label: 'Fora do envio', tone: 'neutral' },
};
const DESTINATION: Record<string, string> = { GOOGLE_ADS: 'Google Ads', META: 'Meta', MICROSOFT_ADS: 'Microsoft Ads' };
const EVENT_LABEL: Record<EventKey, string> = {
  cadastro: 'Cadastro', teste_iniciado: 'Início do teste', processos_importados: 'Importação de processos',
  publicacao_tratada: 'Primeira publicação tratada', pagamento_1: 'Primeiro pagamento', renovacao: 'Renovação',
};
const EVENTS = Object.keys(EVENT_LABEL) as EventKey[];
const NO_SECRETS = { google: '', microsoft: '', meta: '', serviceAccountJson: '', oauthClientSecret: '', oauthRefreshToken: '' };

/**
 * Integrações › Conversões de anúncios:
 * - Google Ads pela Data Manager API (o caminho do Google para integrações novas desde 15/06/2026), com a conta de
 *   serviço ou o cliente OAuth, as ações de conversão de cada evento e o teste com validateOnly; ou pelo arquivo HTTPS
 *   com usuário e senha (importação programada de conversões offline), um dos dois por vez;
 * - a Meta pela Conversions API e a Microsoft Ads pelo arquivo.
 * Desligado por padrão; ligar exige a data da Política de Privacidade publicada. Segredos só são enviados quando
 * preenchidos e nunca voltam do servidor.
 */
export function AdsConversionsPanel() {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<OutboxFilter>('all');
  const q = useQuery({ queryKey: ['sa', 'ads-conversions'], queryFn: ({ signal }) => api.get<ConversionSettingsView>('/superadmin/integrations/ads-conversions', undefined, { signal }) });
  const outbox = useQuery({
    queryKey: ['sa', 'ads-conversions', 'outbox', filter],
    queryFn: ({ signal }) => api.get<{ items: Outbound[]; summary?: OutboxSummary }>('/superadmin/acquisition/conversions', filter === 'all' ? undefined : { filter }, { signal }),
  });
  const [form, setForm] = useState<ConversionSettingsView | null>(null);
  const [secrets, setSecrets] = useState(NO_SECRETS);
  useEffect(() => { if (q.data) setForm(q.data); }, [q.data]);
  const save = useMutation({
    mutationFn: () => {
      const g = form!.google;
      return api.put<ConversionSettingsView>('/superadmin/integrations/ads-conversions', {
        policyPublishedAt: form!.policyPublishedAt || null,
        google: {
          enabled: g.enabled, names: g.names, fileUser: g.fileUser, mode: g.mode, customerId: g.customerId, loginCustomerId: g.loginCustomerId, authType: g.authType,
          oauthClientId: g.oauthClientId, actions: Object.fromEntries(EVENTS.map((e) => [e, g.actions[e] ?? ''])), userData: g.userData, consent: g.consent,
          ...(secrets.google ? { filePassword: secrets.google } : {}),
          ...(secrets.serviceAccountJson ? { serviceAccountJson: secrets.serviceAccountJson } : {}),
          ...(secrets.oauthClientSecret ? { oauthClientSecret: secrets.oauthClientSecret } : {}),
          ...(secrets.oauthRefreshToken ? { oauthRefreshToken: secrets.oauthRefreshToken } : {}),
        },
        microsoft: { enabled: form!.microsoft.enabled, names: form!.microsoft.names, fileUser: form!.microsoft.fileUser, ...(secrets.microsoft ? { filePassword: secrets.microsoft } : {}) },
        meta: { enabled: form!.meta.enabled, names: form!.meta.names, datasetId: form!.meta.datasetId, testEventCode: form!.meta.testEventCode, onlyAdClicks: form!.meta.onlyAdClicks, ...(secrets.meta ? { token: secrets.meta } : {}) },
      });
    },
    onMutate: () => toast.loading('Salvando as conversões de anúncios…'),
    onSuccess: (data, _v, id) => {
      setSecrets(NO_SECRETS);
      qc.setQueryData(['sa', 'ads-conversions'], data);
      qc.invalidateQueries({ queryKey: ['sa', 'integrations'] });
      toast.success('Configuração salva.', { id });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const test = useMutation({
    mutationFn: () => api.post<GoogleTest>('/superadmin/integrations/ads-conversions/google/test', {}),
    onMutate: () => toast.loading('Validando no Google (validateOnly)…'),
    onSuccess: (result, _v, id) => {
      qc.invalidateQueries({ queryKey: ['sa', 'ads-conversions'] });
      if (result.ok) toast.success('O Google aceitou a validação de todas as ações. Nada foi gravado.', { id });
      else toast.error('Há ações com erro. Veja o resultado do teste.', { id });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const retry = useMutation({
    mutationFn: () => api.post<{ requeued: number }>('/superadmin/acquisition/conversions/retry', {}),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['sa', 'ads-conversions', 'outbox'] }); toast.success(`${r.requeued} falha(s) de volta para a fila.`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
  if (!form) return <Skeleton count={6} />;
  const ro = !perms.canWrite;
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const g = form.google;
  const setGoogle = (patch: Partial<GoogleDestination>) => setForm({ ...form, google: { ...g, ...patch } });
  const fileFields = (key: 'google' | 'microsoft', file: string) => (
    <>
      <p className="mt-0 text-sm text-muted-foreground">Na conta de anúncios, crie as conversões com os nomes abaixo e programe a importação pelo endereço <code className="break-all">{`${origin}/api/v1/marketing/conversions/${file}`}</code>, com o usuário e a senha daqui. Só entram os cadastros que chegaram por um clique dessa plataforma, nos últimos 90 dias do clique. Para conferir o formato, use o mesmo endereço com <code>?amostra=1</code>.</p>
      <FormRow cols={2}>
        <Field label="Usuário do arquivo" htmlFor={`${key}-user`}><TextInput id={`${key}-user`} value={form[key].fileUser} disabled={ro} onChange={(e) => setForm({ ...form, [key]: { ...form[key], fileUser: e.target.value } })} /></Field>
        <Field label="Senha do arquivo" htmlFor={`${key}-pass`} hint={form[key].hasFilePassword ? 'Definida. Preencha só para trocar.' : 'Ao menos 16 caracteres.'}><PasswordInput id={`${key}-pass`} autoComplete="new-password" value={secrets[key]} disabled={ro} onChange={(e) => setSecrets({ ...secrets, [key]: e.target.value })} /></Field>
      </FormRow>
    </>
  );
  return (
    <div className="flex flex-col gap-5">
      <Banner tone="warning">Ligue um destino só depois de publicar a Política de Privacidade que descreve o envio (origem, eventos, e-mail e celular em hash) e de avisar os usuários.</Banner>
      <Card title="Política de Privacidade">
        <Field label="Publicada em" htmlFor="policy-date" hint="Sem a data, nenhum destino liga."><CalendarInput id="policy-date" type="date" value={form.policyPublishedAt ?? ''} disabled={ro} onChange={next => setForm({ ...form, policyPublishedAt: next || null })} /></Field>
      </Card>
      <Card title="Google Ads" action={<Switch checked={g.enabled} disabled={ro} label="Ligada" onChange={(enabled) => setGoogle({ enabled })} />}>
        <RadioGroup<'API' | 'FILE'>
          name="google-mode"
          ariaLabel="Como o Google Ads recebe as conversões"
          variant="cards"
          value={g.mode}
          disabled={ro}
          onChange={(mode) => setGoogle({ mode })}
          options={[
            { value: 'API', label: 'Data Manager API (recomendado)', description: 'O servidor envia cada conversão 6 horas depois do clique, com novas tentativas e a confirmação do Google.' },
            { value: 'FILE', label: 'Arquivo (importação programada)', description: 'O Google busca um arquivo HTTPS com usuário e senha, no máximo uma vez por dia.' },
          ]}
        />
        {g.mode === 'API' ? (
          <div className="mt-4 flex flex-col gap-3">
            <p className="mt-0 text-sm text-muted-foreground">Desde 15/06/2026, integrações novas de conversões offline usam a Data Manager API do Google (a UploadClickConversions da Google Ads API recusa quem não enviava antes). Ative a API no projeto do Google Cloud e dê acesso à conta de anúncios para a conta de serviço (ou para o usuário do OAuth).</p>
            <FormRow cols={2}>
              <Field label="ID de cliente do Google Ads" htmlFor="google-customer" hint="A conta que tem as ações de conversão (ex.: 404-317-3603)."><TextInput id="google-customer" inputMode="numeric" value={g.customerId} disabled={ro} onChange={(e) => setGoogle({ customerId: e.target.value })} /></Field>
              <Field label="Conta de administrador (MCC)" htmlFor="google-login" hint="Só se o acesso for por uma conta de administrador."><TextInput id="google-login" inputMode="numeric" value={g.loginCustomerId} disabled={ro} onChange={(e) => setGoogle({ loginCustomerId: e.target.value })} /></Field>
            </FormRow>
            <Field label="Credencial" htmlFor="google-auth">
              <Select id="google-auth" value={g.authType} disabled={ro} onChange={(e) => setGoogle({ authType: e.target.value as GoogleDestination['authType'] })} options={[{ value: 'SERVICE_ACCOUNT', label: 'Conta de serviço do Google Cloud (recomendada)' }, { value: 'OAUTH', label: 'Cliente OAuth com token de atualização' }]} />
            </Field>
            {g.authType === 'SERVICE_ACCOUNT' ? (
              <Field label="Chave JSON da conta de serviço" htmlFor="google-sa" hint={g.hasServiceAccount ? `Definida (${g.serviceAccountEmail}). Cole outra só para trocar.` : 'Cole o conteúdo do arquivo .json baixado no Google Cloud. Fica cifrada.'}>
                <Textarea id="google-sa" rows={3} spellCheck={false} autoComplete="off" value={secrets.serviceAccountJson} disabled={ro} onChange={(e) => setSecrets({ ...secrets, serviceAccountJson: e.target.value })} />
              </Field>
            ) : (
              <FormRow cols={3}>
                <Field label="ID do cliente OAuth" htmlFor="google-client"><TextInput id="google-client" value={g.oauthClientId} disabled={ro} onChange={(e) => setGoogle({ oauthClientId: e.target.value })} /></Field>
                <Field label="Segredo do cliente" htmlFor="google-secret" hint={g.hasOauthClientSecret ? 'Definido. Preencha só para trocar.' : undefined}><PasswordInput id="google-secret" autoComplete="off" value={secrets.oauthClientSecret} disabled={ro} onChange={(e) => setSecrets({ ...secrets, oauthClientSecret: e.target.value })} /></Field>
                <Field label="Token de atualização" htmlFor="google-refresh" hint={g.hasOauthRefreshToken ? 'Definido. Preencha só para trocar.' : 'Escopo datamanager.'}><PasswordInput id="google-refresh" autoComplete="off" value={secrets.oauthRefreshToken} disabled={ro} onChange={(e) => setSecrets({ ...secrets, oauthRefreshToken: e.target.value })} /></Field>
              </FormRow>
            )}
            <ConversionActions customerId={g.customerId} value={g.actions} names={g.names} disabled={ro} onChange={(actions) => setGoogle({ actions })} />
            <Checkbox label="Enviar o e-mail e o celular da conta em SHA-256 junto do gclid (conversões otimizadas para leads)" checked={g.userData} disabled={ro} onCheckedChange={(checked) => setGoogle({ userData: checked === true })} />
            <Field label="Consentimento para dados de anúncios (adUserData)" htmlFor="google-consent" hint="Opcional fora do Espaço Econômico Europeu. Mude só por decisão do responsável pelo tratamento.">
              <Select id="google-consent" value={g.consent} disabled={ro} onChange={(e) => setGoogle({ consent: e.target.value as GoogleDestination['consent'] })} options={[{ value: '', label: 'Não enviar (padrão)' }, { value: 'GRANTED', label: 'Concedido' }, { value: 'DENIED', label: 'Negado' }]} />
            </Field>
            <div className="flex flex-wrap items-center gap-3">
              {!ro && <Button variant="secondary" loading={test.isPending} disabled={!g.apiReady} onClick={() => test.mutate()}>Testar no Google (validateOnly)</Button>}
              <span className="text-sm text-muted-foreground">{g.apiReady ? 'Valida um evento de exemplo por ação, sem gravar nada no Google.' : 'Salve a conta, a credencial e ao menos uma ação para testar.'}</span>
            </div>
            {g.lastTest && <GoogleTestResult test={g.lastTest} />}
          </div>
        ) : (
          <div className="mt-4">{fileFields('google', 'google-ads.csv')}</div>
        )}
        <EventNames value={g.names} disabled={ro} onChange={(names) => setGoogle({ names })} />
      </Card>
      <Card title="Meta (Conversions API)" action={<Switch checked={form.meta.enabled} disabled={ro} label="Ligada" onChange={(enabled) => setForm({ ...form, meta: { ...form.meta, enabled } })} />}>
        <p className="mt-0 text-sm text-muted-foreground">Use o conjunto de dados do portfólio próprio do Orvya. O e-mail, o celular e o identificador do escritório vão em SHA-256; o fbc é montado do fbclid e do momento da chegada.</p>
        <FormRow cols={3}>
          <Field label="Conjunto de dados (ID)" htmlFor="meta-dataset"><TextInput id="meta-dataset" inputMode="numeric" value={form.meta.datasetId} disabled={ro} onChange={(e) => setForm({ ...form, meta: { ...form.meta, datasetId: e.target.value } })} /></Field>
          <Field label="Token de acesso" htmlFor="meta-token" hint={form.meta.hasToken ? 'Definido. Preencha só para trocar.' : undefined}><PasswordInput id="meta-token" autoComplete="off" value={secrets.meta} disabled={ro} onChange={(e) => setSecrets({ ...secrets, meta: e.target.value })} /></Field>
          <Field label="Código de teste" htmlFor="meta-test" hint="Opcional: os eventos aparecem em Eventos de teste."><TextInput id="meta-test" value={form.meta.testEventCode} disabled={ro} onChange={(e) => setForm({ ...form, meta: { ...form.meta, testEventCode: e.target.value } })} /></Field>
        </FormRow>
        <Checkbox label="Enviar só de quem chegou por um anúncio da Meta (fbclid)" checked={form.meta.onlyAdClicks} disabled={ro} onCheckedChange={(checked) => setForm({ ...form, meta: { ...form.meta, onlyAdClicks: checked === true } })} />
        <EventNames value={form.meta.names} disabled={ro} onChange={(names) => setForm({ ...form, meta: { ...form.meta, names } })} />
      </Card>
      <Card title="Microsoft Ads (importação de arquivo)" action={<Switch checked={form.microsoft.enabled} disabled={ro} label="Ligada" onChange={(enabled) => setForm({ ...form, microsoft: { ...form.microsoft, enabled } })} />}>
        {fileFields('microsoft', 'microsoft-ads.csv')}
        <EventNames value={form.microsoft.names} disabled={ro} onChange={(names) => setForm({ ...form, microsoft: { ...form.microsoft, names } })} />
      </Card>
      {!ro && <div><Button loading={save.isPending} onClick={() => save.mutate()}>Salvar</Button></div>}
      <Card
        title="Fila de envios"
        meta="Uma linha por escritório, evento e plataforma; a mesma conversão nunca sai duas vezes (o order_id é o identificador da linha)."
        action={!ro && (outbox.data?.summary?.failedLastWeek ?? 0) > 0 ? <Button size="sm" variant="secondary" loading={retry.isPending} onClick={() => retry.mutate()}>Reenviar falhas do Google</Button> : undefined}
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <Segmented<OutboxFilter> ariaLabel="Filtrar a fila" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'Todas' }, { value: 'pending', label: 'Pendências' }, { value: 'errors', label: 'Falhas' }]} />
          {outbox.data?.summary && <span className="text-sm text-muted-foreground">{outbox.data.summary.dueNow} na fila prontas para sair · {outbox.data.summary.failedLastWeek} falha(s) nos últimos 7 dias</span>}
        </div>
        <Table<Outbound>
          caption="Conversões"
          rows={outbox.data?.items ?? []}
          loading={outbox.isLoading}
          error={outbox.isError ? <ErrorCard error={outbox.error} onRetry={() => outbox.refetch()} /> : undefined}
          rowKey={(r) => r.id}
          columns={[
            { key: 'when', header: 'Quando', width: COLUMN_WIDTH.dateTime, render: (r) => dateTime(r.occurredAt) },
            { key: 'tenant', header: 'Escritório', width: COLUMN_WIDTH.secondary, render: (r) => r.tenant.name ?? r.tenant.id },
            { key: 'event', header: 'Evento', render: (r) => EVENT_LABEL[r.event] ?? r.event },
            { key: 'destination', header: 'Plataforma', width: COLUMN_WIDTH.short, render: (r) => DESTINATION[r.destination] ?? r.destination },
            { key: 'value', header: 'Valor', width: COLUMN_WIDTH.money, align: 'right', render: (r) => (r.valueCents === null ? '—' : formatBRL(r.valueCents / 100)) },
            { key: 'status', header: 'Situação', width: COLUMN_WIDTH.status, render: (r) => { const s = STATUS[r.status === 'SENT' && r.confirmedAt ? 'CONFIRMED' : r.status]; return <Badge tone={s?.tone ?? 'neutral'}>{s?.label ?? r.status}</Badge>; } },
            { key: 'response', header: 'Resposta', render: (r) => <span className="text-sm text-muted-foreground max-lg:min-w-0 max-lg:[overflow-wrap:anywhere]" title={r.lastResponse ?? undefined}>{r.lastResponse ? (r.lastResponse.length > 90 ? `${r.lastResponse.slice(0, 90)}…` : r.lastResponse) : '—'}{r.status === 'PENDING' && r.nextAttemptAt ? ` · próxima: ${dateTime(r.nextAttemptAt)}` : ''}{r.attempts > 1 ? ` · ${r.attempts} tentativas` : ''}</span> },
          ]}
          empty={<EmptyState compact illustration="search" title={filter === 'errors' ? 'Nenhuma falha' : filter === 'pending' ? 'Nada pendente' : 'Nenhuma conversão ainda'} />}
        />
      </Card>
    </div>
  );
}

/** ID de cada ação de conversão no Google Ads (customers/<conta>/conversionActions/<ID> ou só os números). */
function ConversionActions({ customerId, value, names, disabled, onChange }: { customerId: string; value: Partial<Record<EventKey, string>>; names: Record<EventKey, string>; disabled: boolean; onChange: (value: Partial<Record<EventKey, string>>) => void }) {
  const id = useId();
  const account = customerId.replace(/\D/g, '') || '4043173603';
  return (
    <fieldset className="m-0 border-0 p-0">
      <legend className="mb-1 text-sm">Ações de conversão (Metas › Conversões › Resumo, coluna "ID" ou o recurso da API)</legend>
      <FormRow cols={2}>
        {EVENTS.map((event) => (
          <Field key={event} label={`${EVENT_LABEL[event]} — "${names[event]}"`} htmlFor={`${id}-${event}`}>
            <TextInput id={`${id}-${event}`} placeholder={`customers/${account}/conversionActions/…`} value={value[event] ?? ''} disabled={disabled} onChange={(e) => onChange({ ...value, [event]: e.target.value })} />
          </Field>
        ))}
      </FormRow>
    </fieldset>
  );
}

function GoogleTestResult({ test }: { test: GoogleTest }) {
  return (
    <div className="rounded-md border p-3 text-sm">
      <p className="mt-0 mb-2">Último teste em {dateTime(test.at)}: {test.ok ? 'aceito em todas as ações (nada foi gravado no Google).' : 'há ações com erro.'}</p>
      <ul className="m-0 list-none p-0">
        {test.results.map((r) => (
          <li key={r.event} className="flex gap-2"><Badge tone={r.ok ? 'success' : 'danger'}>{r.ok ? 'ok' : 'erro'}</Badge><span className="min-w-0 [overflow-wrap:anywhere]">{EVENT_LABEL[r.event] ?? r.event}: {r.message}</span></li>
        ))}
      </ul>
    </div>
  );
}

function EventNames({ value, disabled, onChange }: { value: Record<EventKey, string>; disabled: boolean; onChange: (value: Record<EventKey, string>) => void }) {
  const id = useId();
  return (
    <details className="mt-3">
      <summary className="cursor-pointer text-sm font-normal">Nomes das conversões na plataforma</summary>
      <FormRow cols={2}>
        {EVENTS.map((event) => (
          <Field key={event} label={EVENT_LABEL[event]} htmlFor={`${id}-${event}`}>
            <TextInput id={`${id}-${event}`} maxLength={100} value={value[event] ?? ''} disabled={disabled} onChange={(e) => onChange({ ...value, [event]: e.target.value })} />
          </Field>
        ))}
      </FormRow>
    </details>
  );
}
