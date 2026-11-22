import { useEffect, useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Banner, Button, Card, Checkbox, EmptyState, Field, FormRow, PasswordInput, Skeleton, Switch, Table, CalendarInput, TextInput, useToast, COLUMN_WIDTH } from '@orvya/ui';
import { formatBRL } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';

type EventKey = 'cadastro' | 'teste_iniciado' | 'processos_importados' | 'publicacao_tratada' | 'pagamento_1' | 'renovacao';
interface Destination { enabled: boolean; names: Record<EventKey, string>; events: EventKey[] }
interface FileDestination extends Destination { fileUser: string; hasFilePassword: boolean }
interface MetaDestination extends Destination { datasetId: string; hasToken: boolean; testEventCode: string; onlyAdClicks: boolean }
export interface ConversionSettingsView {
  policyPublishedAt: string | null;
  google: FileDestination;
  microsoft: FileDestination;
  meta: MetaDestination;
  events: Record<EventKey, string>;
}
interface Outbound { id: string; tenant: { id: string; name: string | null }; event: EventKey; destination: string; valueCents: number | null; occurredAt: string; status: string; attempts: number; lastResponse: string | null }

const STATUS: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'info' }> = {
  PENDING: { label: 'Na fila', tone: 'info' }, SENT: { label: 'Enviada', tone: 'success' }, FAILED: { label: 'Falhou', tone: 'danger' },
  EXPIRED: { label: 'Fora da janela', tone: 'neutral' }, DISABLED: { label: 'Destino desligado', tone: 'neutral' },
};
const DESTINATION: Record<string, string> = { GOOGLE_ADS: 'Google Ads', META: 'Meta', MICROSOFT_ADS: 'Microsoft Ads' };
const EVENT_LABEL: Record<EventKey, string> = {
  cadastro: 'Cadastro', teste_iniciado: 'Teste iniciado', processos_importados: 'Processos importados',
  publicacao_tratada: 'Primeira publicação tratada', pagamento_1: 'Primeiro pagamento', renovacao: 'Renovação',
};

/**
 * Integrações › Conversões de anúncios: Google Ads e Microsoft Ads leem um arquivo HTTPS com usuário e senha
 * (importação programada de conversões offline, sem token de desenvolvedor); a Meta recebe pela Conversions API.
 * Desligado por padrão; ligar exige a data da Política de Privacidade publicada.
 */
export function AdsConversionsPanel() {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['sa', 'ads-conversions'], queryFn: ({ signal }) => api.get<ConversionSettingsView>('/superadmin/integrations/ads-conversions', undefined, { signal }) });
  const outbox = useQuery({ queryKey: ['sa', 'ads-conversions', 'outbox'], queryFn: ({ signal }) => api.get<{ items: Outbound[] }>('/superadmin/acquisition/conversions', undefined, { signal }) });
  const [form, setForm] = useState<ConversionSettingsView | null>(null);
  const [secrets, setSecrets] = useState({ google: '', microsoft: '', meta: '' });
  useEffect(() => { if (q.data) setForm(q.data); }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.put<ConversionSettingsView>('/superadmin/integrations/ads-conversions', {
      policyPublishedAt: form!.policyPublishedAt || null,
      google: { enabled: form!.google.enabled, names: form!.google.names, fileUser: form!.google.fileUser, ...(secrets.google ? { filePassword: secrets.google } : {}) },
      microsoft: { enabled: form!.microsoft.enabled, names: form!.microsoft.names, fileUser: form!.microsoft.fileUser, ...(secrets.microsoft ? { filePassword: secrets.microsoft } : {}) },
      meta: { enabled: form!.meta.enabled, names: form!.meta.names, datasetId: form!.meta.datasetId, testEventCode: form!.meta.testEventCode, onlyAdClicks: form!.meta.onlyAdClicks, ...(secrets.meta ? { token: secrets.meta } : {}) },
    }),
    onMutate: () => toast.loading('Salvando as conversões de anúncios…'),
    onSuccess: (data, _v, id) => {
      setSecrets({ google: '', microsoft: '', meta: '' });
      qc.setQueryData(['sa', 'ads-conversions'], data);
      qc.invalidateQueries({ queryKey: ['sa', 'integrations'] });
      toast.success('Configuração salva.', { id });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
  if (!form) return <Skeleton count={6} />;
  const ro = !perms.canWrite;
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const fileCard = (key: 'google' | 'microsoft', title: string, file: string) => (
    <Card title={title} action={<Switch checked={form[key].enabled} disabled={ro} label="Ligada" onChange={(enabled) => setForm({ ...form, [key]: { ...form[key], enabled } })} />}>
      <p className="mt-0 text-sm text-muted-foreground">Na conta de anúncios, crie as conversões com os nomes abaixo e programe a importação pelo endereço <code className="break-all">{`${origin}/api/v1/marketing/conversions/${file}`}</code>, com o usuário e a senha daqui. Só entram os cadastros que chegaram por um clique dessa plataforma, nos últimos 90 dias.</p>
      <FormRow cols={2}>
        <Field label="Usuário do arquivo" htmlFor={`${key}-user`}><TextInput id={`${key}-user`} value={form[key].fileUser} disabled={ro} onChange={(e) => setForm({ ...form, [key]: { ...form[key], fileUser: e.target.value } })} /></Field>
        <Field label="Senha do arquivo" htmlFor={`${key}-pass`} hint={form[key].hasFilePassword ? 'Definida. Preencha só para trocar.' : 'Ao menos 16 caracteres.'}><PasswordInput id={`${key}-pass`} autoComplete="new-password" value={secrets[key]} disabled={ro} onChange={(e) => setSecrets({ ...secrets, [key]: e.target.value })} /></Field>
      </FormRow>
      <EventNames value={form[key].names} disabled={ro} onChange={(names) => setForm({ ...form, [key]: { ...form[key], names } })} />
    </Card>
  );
  return (
    <div className="flex flex-col gap-5">
      <Banner tone="warning">Ligue um destino só depois de publicar a Política de Privacidade que descreve o envio (origem, eventos, e-mail e celular em hash) e de avisar os usuários.</Banner>
      <Card title="Política de Privacidade">
        <Field label="Publicada em" htmlFor="policy-date" hint="Sem a data, nenhum destino liga."><CalendarInput id="policy-date" type="date" value={form.policyPublishedAt ?? ''} disabled={ro} onChange={next => setForm({ ...form, policyPublishedAt: next || null })} /></Field>
      </Card>
      {fileCard('google', 'Google Ads (importação programada)', 'google-ads.csv')}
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
      {fileCard('microsoft', 'Microsoft Ads (importação de arquivo)', 'microsoft-ads.csv')}
      {!ro && <div><Button loading={save.isPending} onClick={() => save.mutate()}>Salvar</Button></div>}
      <Card title="Fila de envios" meta="Uma linha por escritório, evento e plataforma; a mesma conversão nunca sai duas vezes.">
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
            { key: 'status', header: 'Situação', width: COLUMN_WIDTH.status, render: (r) => <Badge tone={STATUS[r.status]?.tone ?? 'neutral'}>{STATUS[r.status]?.label ?? r.status}</Badge> },
          ]}
          empty={<EmptyState compact illustration="search" title="Nenhuma conversão ainda" />}
        />
      </Card>
    </div>
  );
}

function EventNames({ value, disabled, onChange }: { value: Record<EventKey, string>; disabled: boolean; onChange: (value: Record<EventKey, string>) => void }) {
  const id = useId();
  return (
    <details className="mt-3">
      <summary className="cursor-pointer text-sm font-normal">Nomes das conversões na plataforma</summary>
      <FormRow cols={2}>
        {(Object.keys(EVENT_LABEL) as EventKey[]).map((event) => (
          <Field key={event} label={EVENT_LABEL[event]} htmlFor={`${id}-${event}`}>
            <TextInput id={`${id}-${event}`} maxLength={100} value={value[event] ?? ''} disabled={disabled} onChange={(e) => onChange({ ...value, [event]: e.target.value })} />
          </Field>
        ))}
      </FormRow>
    </details>
  );
}
