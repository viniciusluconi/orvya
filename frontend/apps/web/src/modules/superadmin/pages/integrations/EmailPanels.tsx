import { useState, type ReactNode } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Banner,
  Button,
  Card,
  COLUMN_WIDTH,
  Field,
  FormModal,
  Icon,
  Kpi,
  Pagination,
  Skeleton,
  StatusDot,
  Switch,
  Table,
  TabPanel,
  Tabs,
  TextInput,
  useToast,
  type Column,
} from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import { useUrlTab } from '../../kit';

interface LastRun {
  ok: boolean;
  at: string;
  error?: string;
}
interface EmailOverview {
  api: {
    connected: boolean;
    enabled: boolean;
    address: string | null;
    mailboxId: string | null;
    fromName: string;
    tokenSet: boolean;
    webhook: { id: string; url: string; createdAt: string | null } | null;
    connectedAt: string | null;
    lastTest: LastRun | null;
  };
  smtpConfigured: boolean;
  transport: 'api' | 'smtp' | null;
  inbox: {
    lastUid?: number;
    lastRunAt?: string;
    lastWebhookAt?: string;
    lastResult?: { processed: number; bounces: number };
  };
  stats: {
    byStatus: Record<string, number>;
    total: number;
    bounceRate: number;
    byTemplate: { template: string; label: string; count: number; bounced: number }[];
    daily: { day: string; count: number; bounced: number; failed: number }[];
    suppressed: number;
  };
  reach: {
    connected: boolean;
    enabled: boolean;
    profileUuid: string | null;
    domain: string | null;
    brand: string | null;
    limits: { subscribers_limit?: number; emails_monthly_limit?: number } | null;
    lastSync:
      | (LastRun & {
          contacts?: number;
          created?: number;
          unsubscribed?: number;
          optedOutInApp?: number;
          tags?: number;
        })
      | null;
  };
}
interface SuppressionRow {
  id: string;
  email: string;
  reason: 'HARD_BOUNCE' | 'SOFT_BOUNCE' | 'MANUAL';
  detail: string | null;
  bounceCount: number;
  lastEventAt: string;
  suppressedUntil: string | null;
  active: boolean;
}
interface Page<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
}

const KEY = ['sa', 'integrations', 'email'] as const;
const REASON: Record<SuppressionRow['reason'], string> = {
  HARD_BOUNCE: 'Devolução permanente',
  SOFT_BOUNCE: 'Devoluções seguidas',
  MANUAL: 'Bloqueio manual',
};
const pct = (n: number) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
const num = (n: number | undefined) => (n ?? 0).toLocaleString('pt-BR');

function useEmailAction<B = void>(
  path: string,
  method: 'post' | 'put' | 'del',
  loading: string,
  success: string | ((r: unknown) => string),
  onDone?: () => void,
) {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: B) =>
      method === 'post'
        ? api.post(path, body ?? {})
        : method === 'put'
          ? api.put(path, body ?? {})
          : api.del(path),
    onMutate: () => toast.loading(loading),
    onSuccess: (r, _v, id) => {
      toast.success(typeof success === 'function' ? success(r) : success, { id });
      void qc.invalidateQueries({ queryKey: KEY });
      onDone?.();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
}

type Section = 'overview' | 'sent' | 'deliverability' | 'blocked' | 'api' | 'smtp' | 'reach';
const SECTIONS: Section[] = ['overview', 'sent', 'deliverability', 'blocked', 'api', 'smtp', 'reach'];

/**
 * Super Admin › Integrações › E-mail, em seções no menu lateral: visão geral, e-mails enviados pelo Orvya, entregabilidade, endereços bloqueados, API da Hostinger, SMTP de reserva e
 * campanhas no Reach.
 */
export function EmailIntegration({
  defaultRecipient,
  smtp,
  sent,
}: {
  defaultRecipient: string;
  smtp: ReactNode;
  sent: ReactNode;
}) {
  const [section, setSection] = useUrlTab<Section>(SECTIONS, 'overview');
  const q = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => api.get<EmailOverview>('/superadmin/email', undefined, { signal }),
    refetchInterval: 60_000,
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (!q.data) return <Skeleton count={6} height={22} />;
  const d = q.data;
  const failed = d.stats.byStatus.FAILED ?? 0;
  const on = (ok: boolean) => ({
    tone: ok ? ('success' as const) : ('off' as const),
    label: ok ? 'Ligado' : 'Desligado',
  });
  return (
    <div className="flex flex-col gap-6">
      <Tabs<Section>
        idPrefix="email"
        ariaLabel="Seções da integração de e-mail"
        value={section}
        onChange={setSection}
        items={[
          { key: 'overview', label: 'Visão geral', icon: <Icon name="th-large" /> },
          {
            key: 'sent',
            label: 'Enviados',
            icon: <Icon name="paper-plane" />,
            status: failed > 0 ? { tone: 'danger', label: `${failed} com falha` } : null,
          },
          { key: 'deliverability', label: 'Entregabilidade', icon: <Icon name="envelope-circle-check" /> },
          {
            key: 'blocked',
            label: 'Bloqueados',
            icon: <Icon name="ban" />,
            status:
              d.stats.suppressed > 0 ? { tone: 'warning', label: `${d.stats.suppressed} bloqueados` } : null,
          },
          { key: 'api', label: 'API da Hostinger', icon: <Icon name="plug" />, status: on(d.api.enabled) },
          {
            key: 'smtp',
            label: 'SMTP de reserva',
            icon: <Icon name="server" />,
            status: on(d.smtpConfigured),
          },
          {
            key: 'reach',
            label: 'Campanhas',
            icon: <Icon name="bullhorn" />,
            status: on(d.reach.connected && d.reach.enabled),
          },
        ]}
      />
      <TabPanel idPrefix="email" value={section} className="flex flex-col gap-5">
        {section === 'overview' && <Overview d={d} go={setSection} />}
        {section === 'sent' && (
          <Card
            title="E-mails enviados pelo Orvya"
            meta="Sem o conteúdo. Os que falharam podem voltar à fila."
            flush
          >
            {sent}
          </Card>
        )}
        {section === 'deliverability' && <DeliverabilityCard d={d} />}
        {section === 'blocked' && (
          <Card
            title="Endereços bloqueados"
            meta="Devoluções permanentes bloqueiam até alguém liberar; temporárias, a partir da terceira em 7 dias, por 7 dias."
            flush
          >
            <Suppressions />
          </Card>
        )}
        {section === 'api' && <ApiCard d={d} defaultRecipient={defaultRecipient} />}
        {section === 'smtp' && smtp}
        {section === 'reach' && <ReachCard d={d} />}
      </TabPanel>
    </div>
  );
}

function Overview({ d, go }: { d: EmailOverview; go: (s: Section) => void }) {
  const s = d.stats;
  const sent = (s.byStatus.SENT ?? 0) + (s.byStatus.BOUNCED ?? 0);
  const inbox = d.inbox;
  const steps: { label: string; detail: string; ok: boolean; section: Section }[] = [
    {
      label: 'Envio pela API da Hostinger',
      detail: d.api.enabled
        ? `Saindo por ${d.api.address}`
        : d.api.connected
          ? 'Conectada, mas o envio pela API está desligado'
          : 'Não conectada',
      ok: d.api.enabled,
      section: 'api',
    },
    {
      label: 'Leitura das devoluções',
      detail: d.api.webhook
        ? `Webhook ativo${inbox.lastRunAt ? ` · última leitura ${dateTime(inbox.lastRunAt)}` : ''}`
        : 'Sem webhook: só a leitura de 10 em 10 minutos',
      ok: !!d.api.webhook,
      section: 'api',
    },
    {
      label: 'SMTP de reserva',
      detail: d.smtpConfigured ? 'Configurado: assume se a API recusar antes de aceitar' : 'Não configurado',
      ok: d.smtpConfigured,
      section: 'smtp',
    },
    {
      label: 'Campanhas no Reach',
      detail: d.reach.connected
        ? `${d.reach.domain ?? ''}${d.reach.lastSync?.ok ? ` · ${num(d.reach.lastSync.contacts)} contatos` : ''}`
        : 'Não conectado',
      ok: d.reach.connected && d.reach.enabled,
      section: 'reach',
    },
  ];
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <Kpi
          label="E-mails em 30 dias"
          value={num(s.total)}
          hint={`${num(sent)} enviados`}
          onClick={() => go('sent')}
        />
        <Kpi
          label="Taxa de devolução"
          value={pct(s.bounceRate)}
          tone={s.bounceRate >= 2 ? 'danger' : s.bounceRate > 0 ? 'warning' : 'success'}
          hint={`${num(s.byStatus.BOUNCED)} devolvidos`}
          onClick={() => go('deliverability')}
        />
        <Kpi
          label="Endereços bloqueados"
          value={num(s.suppressed)}
          tone={s.suppressed > 0 ? 'warning' : 'default'}
          onClick={() => go('blocked')}
        />
      </div>
      <Card title="Como os e-mails estão funcionando" flush>
        <ul className="m-0 list-none divide-y divide-border p-0">
          {steps.map((st) => (
            <li key={st.label}>
              <button
                type="button"
                onClick={() => go(st.section)}
                className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-muted"
              >
                <StatusDot tone={st.ok ? 'success' : 'off'} label={st.ok ? 'Ok' : 'Pendente'} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{st.label}</span>
                  <span className="block truncate text-xs text-muted-foreground">{st.detail}</span>
                </span>
                <Icon name="angle-right" size="sm" aria-hidden className="shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      </Card>
      {(s.byStatus.FAILED ?? 0) > 0 && (
        <Banner tone="warning" title={`${num(s.byStatus.FAILED)} e-mails com falha nos últimos 30 dias`}>
          <Button size="sm" variant="outline" className="mt-2" onClick={() => go('sent')}>
            Ver e reenviar
          </Button>
        </Banner>
      )}
    </>
  );
}

function ApiCard({ d, defaultRecipient }: { d: EmailOverview; defaultRecipient: string }) {
  const perms = useSaPerms();
  const a = d.api;
  const [modal, setModal] = useState<'edit' | 'test' | 'disconnect' | null>(null);
  const [form, setForm] = useState({ token: '', fromName: a.fromName, enabled: a.enabled || !a.connected });
  const [to, setTo] = useState(defaultRecipient);
  const save = useEmailAction<{ token?: string; fromName?: string; enabled?: boolean }>(
    '/superadmin/email/api',
    'put',
    'Conectando à API de e-mail…',
    'API de e-mail atualizada.',
    () => setModal(null),
  );
  const toggle = useEmailAction<{ enabled: boolean }>(
    '/superadmin/email/api',
    'put',
    'Salvando…',
    'Envio atualizado.',
  );
  const test = useEmailAction<{ to: string }>(
    '/superadmin/email/api/test',
    'post',
    'Enviando e-mail de teste…',
    (r) =>
      (r as { ok: boolean; error?: string }).ok
        ? 'E-mail de teste enviado pela API.'
        : `Falhou: ${(r as { error?: string }).error ?? ''}`,
    () => setModal(null),
  );
  const webhook = useEmailAction(
    '/superadmin/email/api/webhook',
    'post',
    'Criando o webhook…',
    'Webhook criado na caixa.',
  );
  const sync = useEmailAction('/superadmin/email/inbox/sync', 'post', 'Lendo a caixa…', (r) => {
    const x = r as { processed?: number; bounces?: number; skipped?: string };
    return x.skipped
      ? 'Leitura já em andamento.'
      : `${x.processed ?? 0} mensagens lidas: ${x.bounces ?? 0} devoluções.`;
  });
  const disconnect = useEmailAction(
    '/superadmin/email/api',
    'del',
    'Desconectando…',
    'API de e-mail desconectada.',
    () => setModal(null),
  );
  const inbox = d.inbox;
  return (
    <>
      <Card
        title="Envio pela API da Hostinger"
        action={
          a.connected ? (
            <Badge tone={a.enabled ? 'success' : 'neutral'}>
              {a.enabled ? 'Enviando pela API' : 'Envio pela API desligado'}
            </Badge>
          ) : (
            <Badge tone="warning">Não conectada</Badge>
          )
        }
        rows={[
          ['Caixa que envia', a.address ?? '—'],
          ['Nome do remetente', a.fromName],
          [
            'Como os e-mails saem agora',
            d.transport === 'api'
              ? 'Mail API da Hostinger' + (d.smtpConfigured ? ' (SMTP de reserva)' : '')
              : d.transport === 'smtp'
                ? 'SMTP'
                : 'Nenhum envio configurado',
          ],
          ...(a.connected
            ? ([
                [
                  'Envio pela API',
                  <Switch
                    key="s"
                    checked={a.enabled}
                    disabled={!perms.canWrite || toggle.isPending}
                    onChange={(enabled) => toggle.mutate({ enabled })}
                    label={a.enabled ? 'Ligado' : 'Desligado'}
                  />,
                ],
                [
                  'Webhook de mensagens recebidas',
                  a.webhook ? (
                    <span key="w">
                      Ativo{a.webhook.createdAt ? ` · desde ${dateTime(a.webhook.createdAt)}` : ''}
                    </span>
                  ) : (
                    <span key="w" className="text-destructive">
                      Não criado (a leitura de 10 em 10 min continua)
                    </span>
                  ),
                ],
                [
                  'Última leitura da caixa',
                  inbox.lastRunAt
                    ? `${dateTime(inbox.lastRunAt)}${inbox.lastResult ? ` · ${inbox.lastResult.processed} lidas, ${inbox.lastResult.bounces} devoluções` : ''}`
                    : 'Ainda não leu',
                ],
                ['Último aviso do webhook', inbox.lastWebhookAt ? dateTime(inbox.lastWebhookAt) : '—'],
                [
                  'Último teste',
                  a.lastTest ? (
                    <span key="t" className={a.lastTest.ok ? undefined : 'text-destructive'}>
                      {a.lastTest.ok ? 'Aprovado' : (a.lastTest.error ?? 'Falhou')} ·{' '}
                      {dateTime(a.lastTest.at)}
                    </span>
                  ) : (
                    'Nunca testado'
                  ),
                ],
              ] as [string, ReactNode][])
            : []),
        ]}
        footer={
          perms.canWrite && (
            <>
              <Button
                onClick={() => {
                  setForm({ token: '', fromName: a.fromName, enabled: a.enabled || !a.connected });
                  setModal('edit');
                }}
              >
                {a.connected ? 'Alterar conexão' : 'Conectar API de e-mail'}
              </Button>
              {a.connected && (
                <Button variant="outline" onClick={() => setModal('test')}>
                  Enviar teste
                </Button>
              )}
              {a.connected && (
                <Button variant="outline" loading={sync.isPending} onClick={() => sync.mutate()}>
                  Ler caixa agora
                </Button>
              )}
              {a.connected && (
                <Button variant="outline" loading={webhook.isPending} onClick={() => webhook.mutate()}>
                  {a.webhook ? 'Recriar webhook' : 'Criar webhook'}
                </Button>
              )}
              {a.connected && (
                <Button variant="destructive" onClick={() => setModal('disconnect')}>
                  Desconectar
                </Button>
              )}
            </>
          )
        }
      >
        {!a.connected && (
          <Banner tone="info" title="Envio sem SMTP">
            Com a API conectada, os e-mails do Orvya saem pela caixa da Hostinger e as devoluções bloqueiam
            endereços inválidos.
          </Banner>
        )}
      </Card>
      <FormModal
        open={modal === 'edit'}
        onClose={() => setModal(null)}
        title={a.connected ? 'Alterar API de e-mail' : 'Conectar API de e-mail'}
        confirmLabel="Salvar"
        loading={save.isPending}
        disabled={!a.tokenSet && !form.token.trim()}
        onConfirm={() =>
          save.mutate({
            token: form.token.trim() || undefined,
            fromName: form.fromName.trim() || undefined,
            enabled: form.enabled,
          })
        }
      >
        <Field
          label="Token da API de e-mail"
          htmlFor="mail-api-token"
          required={!a.tokenSet}
          hint={
            a.tokenSet
              ? 'Deixe em branco para manter o token atual.'
              : 'hPanel › E-mails › orvya.net › Agentic mail › API › Create API token, com a caixa e as ações SMTP/IMAP e webhooks.'
          }
        >
          <TextInput
            id="mail-api-token"
            type="password"
            autoComplete="off"
            value={form.token}
            onChange={(e) => setForm({ ...form, token: e.target.value })}
          />
        </Field>
        <Field label="Nome do remetente" htmlFor="mail-api-from">
          <TextInput
            id="mail-api-from"
            value={form.fromName}
            maxLength={100}
            onChange={(e) => setForm({ ...form, fromName: e.target.value })}
          />
        </Field>
        <Switch
          checked={form.enabled}
          onChange={(enabled) => setForm({ ...form, enabled })}
          label="Enviar os e-mails do Orvya pela API"
        />
      </FormModal>
      <FormModal
        open={modal === 'test'}
        onClose={() => setModal(null)}
        title="Enviar e-mail de teste pela API"
        confirmLabel="Enviar"
        loading={test.isPending}
        disabled={!to}
        onConfirm={() => test.mutate({ to })}
      >
        <Field label="Destinatário" required htmlFor="mail-api-to">
          <TextInput id="mail-api-to" type="email" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </FormModal>
      <FormModal
        open={modal === 'disconnect'}
        onClose={() => setModal(null)}
        title="Desconectar a API de e-mail?"
        danger
        confirmLabel="Desconectar"
        loading={disconnect.isPending}
        onConfirm={() => disconnect.mutate()}
      >
        <p className="m-0">
          Os e-mails voltam a sair pelo SMTP{d.smtpConfigured ? '' : ', que não está configurado'}. O webhook
          da caixa é removido e as devoluções deixam de ser lidas.
        </p>
      </FormModal>
    </>
  );
}

function DeliverabilityCard({ d }: { d: EmailOverview }) {
  const s = d.stats;
  const sent = (s.byStatus.SENT ?? 0) + (s.byStatus.BOUNCED ?? 0);
  const columns: Column<EmailOverview['stats']['byTemplate'][number]>[] = [
    { key: 'label', header: 'Modelo', render: (r) => <span title={r.template}>{r.label}</span> },
    {
      key: 'count',
      header: 'E-mails',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => num(r.count),
    },
    {
      key: 'bounced',
      header: 'Devolvidos',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => (r.bounced ? <span className="text-destructive">{num(r.bounced)}</span> : '0'),
    },
  ];
  const max = Math.max(1, ...s.daily.map((x) => x.count));
  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="E-mails em 30 dias" value={num(s.total)} />
        <Kpi label="Enviados" value={num(sent)} tone="success" />
        <Kpi
          label="Devolvidos"
          value={num(s.byStatus.BOUNCED)}
          tone={(s.byStatus.BOUNCED ?? 0) > 0 ? 'danger' : 'default'}
          hint={`Taxa de ${pct(s.bounceRate)}`}
        />
        <Kpi
          label="Com falha"
          value={num(s.byStatus.FAILED)}
          tone={(s.byStatus.FAILED ?? 0) > 0 ? 'warning' : 'default'}
        />
        <Kpi
          label="Cancelados"
          value={num(s.byStatus.CANCELED)}
          hint="Sem acesso, aviso desligado ou bloqueado"
        />
        <Kpi label="Bloqueados" value={num(s.suppressed)} tone={s.suppressed > 0 ? 'warning' : 'default'} />
      </div>
      {s.bounceRate >= 2 && (
        <Banner tone="warning" title="Taxa de devolução alta">
          Acima de 2% os provedores começam a desconfiar do remetente. Revise os endereços bloqueados e os
          cadastros com e-mail errado.
        </Banner>
      )}
      <Card title="E-mails por dia" meta="Últimos 14 dias, no horário de Brasília.">
        {s.daily.length === 0 ? (
          <p className="m-0 text-sm text-muted-foreground">Nenhum e-mail no período.</p>
        ) : (
          <div>
            <div
              className="flex h-40 items-end gap-1.5"
              role="img"
              aria-label={`E-mails por dia: ${s.daily.map((x) => `${x.day.slice(8)}/${x.day.slice(5, 7)} ${x.count}`).join(', ')}`}
            >
              {s.daily.map((x) => {
                const ok = x.count - x.bounced - x.failed;
                return (
                  <div
                    key={x.day}
                    className="group relative flex h-full min-w-0 flex-1 flex-col justify-end"
                    title={`${x.day.slice(8)}/${x.day.slice(5, 7)}: ${x.count} e-mails${x.bounced ? `, ${x.bounced} devolvidos` : ''}${x.failed ? `, ${x.failed} com falha` : ''}`}
                  >
                    <div
                      className="flex flex-col overflow-hidden rounded-t-sm"
                      style={{ height: `${(x.count / max) * 100}%` }}
                    >
                      {x.failed > 0 && <div className="bg-warning" style={{ flex: x.failed }} />}
                      {x.bounced > 0 && <div className="bg-destructive" style={{ flex: x.bounced }} />}
                      <div className="bg-primary group-hover:opacity-80" style={{ flex: Math.max(ok, 0) }} />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="mt-1.5 flex gap-1.5 text-[11px] text-muted-foreground">
              {s.daily.map((x) => (
                <span key={x.day} className="min-w-0 flex-1 truncate text-center">
                  {x.day.slice(8)}/{x.day.slice(5, 7)}
                </span>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-4 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm bg-primary" />
                Enviados
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm bg-destructive" />
                Devolvidos
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm bg-warning" />
                Com falha
              </span>
            </div>
          </div>
        )}
      </Card>
      <Card title="Por modelo" meta="Últimos 30 dias." flush>
        <Table
          caption="E-mails por modelo nos últimos 30 dias"
          columns={columns}
          rows={s.byTemplate}
          rowKey={(r) => r.template}
          empty="Nenhum e-mail nos últimos 30 dias."
        />
      </Card>
    </>
  );
}

function Suppressions() {
  const perms = useSaPerms();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<'active' | ''>('active');
  const [adding, setAdding] = useState(false);
  const [email, setEmail] = useState('');
  const q = useQuery({
    queryKey: [...KEY, 'suppressions', page, status],
    queryFn: ({ signal }) =>
      api.get<Page<SuppressionRow>>(
        '/superadmin/email/suppressions',
        { page: String(page), pageSize: '20', status },
        { signal },
      ),
    placeholderData: keepPreviousData,
  });
  const releaseMut = useMutation({
    mutationFn: (id: string) => api.del(`/superadmin/email/suppressions/${id}`),
  });
  const qc = useQueryClient();
  const toast = useToast();
  const block = useEmailAction<{ email: string }>(
    '/superadmin/email/suppressions',
    'post',
    'Bloqueando…',
    'Endereço bloqueado.',
    () => {
      setAdding(false);
      setEmail('');
    },
  );
  const columns: Column<SuppressionRow>[] = [
    { key: 'email', header: 'Endereço', render: (r) => <span className="break-all">{r.email}</span> },
    {
      key: 'reason',
      header: 'Motivo',
      render: (r) => (
        <span>
          {REASON[r.reason]}
          {r.reason === 'SOFT_BOUNCE' ? ` (${r.bounceCount})` : ''}
          {r.detail && (
            <span className="block small muted break-words" title={r.detail}>
              {r.detail.slice(0, 140)}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'when',
      header: 'Última devolução',
      width: COLUMN_WIDTH.dateTime,
      render: (r) => <span className="whitespace-nowrap">{dateTime(r.lastEventAt)}</span>,
    },
    {
      key: 'status',
      header: 'Situação',
      width: COLUMN_WIDTH.status,
      render: (r) =>
        r.active ? (
          <Badge tone="danger">
            {r.suppressedUntil ? `Até ${dateTime(r.suppressedUntil)}` : 'Bloqueado'}
          </Badge>
        ) : (
          <Badge>Liberado</Badge>
        ),
    },
  ];
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
        <Switch
          checked={status === 'active'}
          onChange={(on) => {
            setStatus(on ? 'active' : '');
            setPage(1);
          }}
          label="Só os bloqueados"
        />
        {perms.canWrite && (
          <Button size="sm" variant="outline" className="ml-auto" onClick={() => setAdding(true)}>
            Bloquear endereço
          </Button>
        )}
      </div>
      <Table<SuppressionRow>
        caption="Endereços bloqueados"
        columns={columns}
        rows={q.data?.data ?? []}
        loading={q.isLoading}
        rowKey={(r) => r.id}
        empty="Nenhum endereço bloqueado. As devoluções permanentes aparecem aqui automaticamente."
        actionsVisibility="always"
        actions={(r) =>
          perms.canWrite && r.active ? (
            <Button
              size="sm"
              variant="outline"
              disabled={releaseMut.isPending}
              onClick={() => {
                const id = toast.loading('Liberando o endereço…');
                releaseMut.mutate(r.id, {
                  onSuccess: () => {
                    toast.success('Endereço liberado para novos envios.', { id });
                    void qc.invalidateQueries({ queryKey: KEY });
                  },
                  onError: (e) => toast.error(errorMessage(e), { id }),
                });
              }}
            >
              Liberar
            </Button>
          ) : null
        }
      />
      {(q.data?.total ?? 0) > (q.data?.pageSize ?? 20) && (
        <div className="px-5">
          <Pagination
            page={page}
            pageSize={q.data?.pageSize ?? 20}
            total={q.data?.total ?? 0}
            onPage={setPage}
          />
        </div>
      )}
      <FormModal
        open={adding}
        onClose={() => setAdding(false)}
        title="Bloquear endereço"
        confirmLabel="Bloquear"
        loading={block.isPending}
        disabled={!email.trim()}
        onConfirm={() => block.mutate({ email: email.trim() })}
      >
        <Field
          label="E-mail"
          htmlFor="suppress-email"
          required
          hint="Os e-mails de acesso (senha e códigos) continuam saindo para este endereço."
        >
          <TextInput
            id="suppress-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
      </FormModal>
    </>
  );
}

function ReachCard({ d }: { d: EmailOverview }) {
  const perms = useSaPerms();
  const r = d.reach;
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState('');
  const save = useEmailAction<{ token?: string; enabled?: boolean }>(
    '/superadmin/email/reach',
    'put',
    'Conectando ao Reach…',
    'Reach conectado.',
    () => {
      setOpen(false);
      setToken('');
    },
  );
  const toggle = useEmailAction<{ enabled: boolean }>(
    '/superadmin/email/reach',
    'put',
    'Salvando…',
    'Sincronização atualizada.',
  );
  const sync = useEmailAction(
    '/superadmin/email/reach/sync',
    'post',
    'Sincronizando os contatos com o Reach…',
    (x) => {
      const s = x as {
        contacts?: number;
        created?: number;
        unsubscribed?: number;
        optedOutInApp?: number;
        resubscribed?: number;
        tags?: number;
        skipped?: string;
      };
      return s.skipped
        ? 'Sincronização já em andamento.'
        : `${s.contacts ?? 0} contatos conferidos: ${s.created ?? 0} novos, ${s.tags ?? 0} tags, ${(s.unsubscribed ?? 0) + (s.optedOutInApp ?? 0) + (s.resubscribed ?? 0)} inscrições alinhadas.`;
    },
  );
  const disconnect = useEmailAction(
    '/superadmin/email/reach',
    'del',
    'Desconectando…',
    'Reach desconectado.',
  );
  const last = r.lastSync;
  return (
    <>
      <Card
        title="Campanhas (Hostinger Reach)"
        action={
          r.connected ? (
            <Badge tone={r.enabled ? 'success' : 'neutral'}>
              {r.enabled ? 'Sincronizando todo dia' : 'Sincronização automática desligada'}
            </Badge>
          ) : (
            <Badge tone="warning">Não conectado</Badge>
          )
        }
        rows={
          r.connected
            ? [
                ['Perfil', `${r.brand ?? '—'} · ${r.domain ?? '—'}`],
                [
                  'Limites do plano',
                  r.limits
                    ? `${num(r.limits.subscribers_limit)} contatos · ${num(r.limits.emails_monthly_limit)} e-mails por mês`
                    : '—',
                ],
                [
                  'Sincronização diária (3h40)',
                  <Switch
                    key="s"
                    checked={r.enabled}
                    disabled={!perms.canWrite || toggle.isPending}
                    onChange={(enabled) => toggle.mutate({ enabled })}
                    label={r.enabled ? 'Ligada' : 'Desligada'}
                  />,
                ],
                [
                  'Última sincronização',
                  last ? (
                    <span key="l" className={last.ok ? undefined : 'text-destructive'}>
                      {last.ok
                        ? `${num(last.contacts)} contatos, ${num(last.created)} novos, ${num(last.tags)} tags`
                        : (last.error ?? 'Falhou')}{' '}
                      · {dateTime(last.at)}
                    </span>
                  ) : (
                    'Nunca sincronizado'
                  ),
                ],
              ]
            : [['Situação', 'Conecte com o token da API da conta Hostinger (hPanel › Perfil › API).']]
        }
        footer={
          perms.canWrite && (
            <>
              <Button onClick={() => setOpen(true)}>
                {r.connected ? 'Alterar token' : 'Conectar Reach'}
              </Button>
              {r.connected && (
                <Button variant="outline" loading={sync.isPending} onClick={() => sync.mutate()}>
                  Sincronizar agora
                </Button>
              )}
              {r.connected && r.profileUuid && (
                <Button
                  variant="outline"
                  onClick={() =>
                    window.open(`https://reach.hostinger.com/${r.profileUuid}`, '_blank', 'noopener')
                  }
                >
                  Abrir o Reach
                </Button>
              )}
              {r.connected && (
                <Button
                  variant="destructive"
                  loading={disconnect.isPending}
                  onClick={() => disconnect.mutate()}
                >
                  Desconectar
                </Button>
              )}
            </>
          )
        }
      >
        {r.connected && (
          <Banner tone="gray">
            Os usuários ativos dos escritórios viram contatos com as tags “Cliente Orvya”, “Plano: …”,
            “Situação: …” e “Titular do escritório”. As campanhas são montadas e enviadas no Reach; quem
            desliga “Novidades e dicas do Orvya” no perfil fica descadastrado.
          </Banner>
        )}
      </Card>
      <FormModal
        open={open}
        onClose={() => setOpen(false)}
        title="Conectar o Hostinger Reach"
        confirmLabel="Salvar"
        loading={save.isPending}
        disabled={!r.connected && !token.trim()}
        onConfirm={() =>
          save.mutate({ token: token.trim() || undefined, enabled: r.connected ? r.enabled : true })
        }
      >
        <Field
          label="Token da API da Hostinger"
          htmlFor="reach-token"
          required={!r.connected}
          hint="hPanel › Perfil › API. É o token da conta, não o da API de e-mail."
        >
          <TextInput
            id="reach-token"
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
        </Field>
      </FormModal>
    </>
  );
}
