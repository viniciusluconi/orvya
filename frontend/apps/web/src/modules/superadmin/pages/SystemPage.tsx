import { TabPanel, COLUMN_WIDTH } from '@orvya/ui';
import { useState, type ReactNode } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon, Badge, Button, Card, DescriptionList, Disclosure, PageHeader, Banner, Skeleton, Sub, Table, Tabs, Tooltip, useToast, type Column } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { bytes, dateTime } from '@/lib/format';
import { useQueryFilters, ActionModal, ErrorCard, StatusBadge, useSaPerms } from '../ui';
import { copyText } from '@/lib/clipboard';
import MailTab from './system/MailTab';

interface SystemInfo {
  version: { app: string; gitSha: string; node: string; nest?: string; prisma?: string; postgres?: string; redis?: string; buildDate?: string };
  migrations: { applied: { name: string; finishedAt: string | null }[]; pending: number };
  database: { sizeBytes: number | string; tables: { name: string; sizeBytes: number | string }[]; connections: { active: number; max: number } };
  health: Record<string, unknown>;
  maintenance?: { enabled?: boolean; message?: string | null } | null;
}
interface Queues {
  queues: { name: string; waiting: number; active: number; delayed: number; failed: number; completed: number }[];
  failedJobs: { id: string; name: string; failedReason: string | null; finishedOn: number | string | null; attemptsMade?: number }[];
}
interface JobDef {
  name: string;
  pattern: string | null;
  runnable: boolean;
}

const ok = (v: unknown) => v === true || (typeof v === 'object' && v !== null && (v as { ok?: boolean }).ok === true);
const SERVICE_LABEL: Record<string, string> = { api: 'Aplicação', database: 'Banco de dados', redis: 'Filas e memória temporária', storage: 'Armazenamento de arquivos', smtp: 'E-mail', worker: 'Processamento em segundo plano' };
/** Nomes das tarefas que o painel pode executar; as demais mostram o código. */
const JOB_LABEL: Record<string, string> = {
  'asaas.reconcile': 'Conferir as cobranças da plataforma com o provedor',
  'asaas.reconcile.tenants': 'Conferir as cobranças dos escritórios com os provedores',
  'subscriptions.dunning': 'Executar a cobrança automática',
  'subscriptions.applyScheduled': 'Aplicar mudanças de plano agendadas',
  'trial.expire': 'Encerrar avaliações vencidas',
  'limits.expire': 'Encerrar exceções de limite vencidas',
  'platform.metrics.snapshot': 'Calcular os indicadores financeiros do dia',
  'exports.cleanup': 'Remover exportações vencidas',
  'asaas.keepalive': 'Verificar a conexão com o provedor',
  'asaas.webhook.sweep': 'Reprocessar notificações pendentes',
  'asaas.webhook.register': 'Registrar as notificações no provedor',
  'mail.sweep': 'Reenviar e-mails pendentes',
};
const jobLabel = (name: string) => JOB_LABEL[name] ?? name;

export default function SystemPage() {
  const f = useQueryFilters({ tab: 'system' });
  const tab = ['system', 'jobs', 'mail', 'indexes'].includes(f.values.tab) ? f.values.tab : 'system';
  const setTab = (key: string) => f.set({ tab: key });
  if (tab === 'indexes') return <Navigate to="/superadmin/integrations/indices" replace />;
  return (
    <>
      <PageHeader title="Saúde do sistema" subtitle="Confira se os serviços estão funcionando, as tarefas em segundo plano e as atualizações da plataforma." />
      <Tabs idPrefix="tabs-systempage-1"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'system', label: 'Visão geral' },
          { key: 'jobs', label: 'Tarefas em segundo plano' },
          { key: 'mail', label: 'E-mails' },
        ]}
      /><TabPanel idPrefix="tabs-systempage-1" value={tab}>
      <div className="mt-6">
        {tab === 'system' && <Overview />}
        {tab === 'jobs' && <JobsTab />}
        {tab === 'mail' && <MailTab />}
      </div>
    </TabPanel></>
  );
}

function Overview() {
  const toast = useToast();
  const q = useQuery({ queryKey: ['sa', 'system'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<SystemInfo>('/superadmin/system', undefined, { signal }) });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  if (!d) return <Skeleton count={8} height={20} />;
  const services = Object.keys(d.health).map((k): [ReactNode, ReactNode] => [
    SERVICE_LABEL[k] ?? k,
    ok(d.health[k]) ? <StatusBadge status="ACTIVE" kind="generic" label="Funcionando" /> : d.health[k] === null ? <Badge tone="warning">Não verificado</Badge> : <StatusBadge status="FAILED" kind="generic" label="Precisa de atenção" />,
  ]);
  return (
    <div className="stack">
      {d.migrations.pending > 0 && (
        <Banner tone="warning" title={`${d.migrations.pending} ${d.migrations.pending === 1 ? 'atualização pendente' : 'atualizações pendentes'} no banco de dados`}>
          São aplicadas automaticamente na próxima atualização do sistema.
        </Banner>
      )}
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Card title="Serviços">
          <DescriptionList items={services} />
        </Card>
        <Card
          title="Versão"
          action={
            <Button variant="link" icon={<Icon name="content_copy" size={14} />} onClick={() => copyText(JSON.stringify({ version: d.version, migrations: { pending: d.migrations.pending, applied: d.migrations.applied.length }, health: d.health }, null, 2), toast)}>
              Copiar diagnóstico
            </Button>
          }
        >
          <div className="stack-sm">
            <DescriptionList items={[['Orvya', d.version.app], ...(d.version.buildDate ? [['Gerada em', d.version.buildDate] as [string, string]] : [])]} />
            <Disclosure title="Componentes técnicos">
              <DescriptionList items={[
                ['Revisão do código', (d.version.gitSha ?? '').slice(0, 7)],
                ['Node', d.version.node],
                ['NestJS', d.version.nest ?? '—'],
                ['Prisma', d.version.prisma ?? '—'],
                ['PostgreSQL', d.version.postgres ?? '—'],
                ['Redis', d.version.redis ?? '—'],
              ]} />
            </Disclosure>
          </div>
        </Card>
      </div>
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Card title="Banco de dados" action={<Link to="/superadmin/database" className="text-sm text-primary-text underline underline-offset-4">Gerenciar conexões</Link>}>
          <div className="stack-sm">
            <DescriptionList items={[
              ['Tamanho total', bytes(Number(d.database.sizeBytes))],
              ['Conexões em uso', `${d.database.connections.active} de ${d.database.connections.max}`],
            ]} />
            <Disclosure title="Maiores tabelas">
              <DescriptionList items={d.database.tables.map((t): [string, string] => [t.name, bytes(Number(t.sizeBytes))])} />
            </Disclosure>
          </div>
        </Card>
        <Card title="Atualizações do banco" action={<Badge tone={d.migrations.pending ? 'warning' : 'success'}>{d.migrations.pending ? `${d.migrations.pending} ${d.migrations.pending === 1 ? 'pendente' : 'pendentes'}` : 'Em dia'}</Badge>} meta={`${d.migrations.applied.length} atualizações aplicadas.`}>
          <Disclosure title="Ver atualizações aplicadas">
            <div tabIndex={0} role="region" aria-label="Atualizações aplicadas" className="max-h-90 overflow-y-auto">
              <DescriptionList items={d.migrations.applied.map((m): [string, string] => [m.name, m.finishedAt ? dateTime(m.finishedAt) : 'em andamento'])} />
            </div>
          </Disclosure>
        </Card>
      </div>
      {d.maintenance && (
        <Card title="Manutenção">
          <div className="stack-sm">
            <DescriptionList items={[
              ['Situação', <Badge tone={d.maintenance.enabled ? 'caution' : 'success'}>{d.maintenance.enabled ? 'Manutenção ativa' : 'Operação normal'}</Badge>],
              ['Mensagem', d.maintenance.message || '—'],
            ]} />
            <p className="muted m-0">
              Altere em <Link to="/superadmin/settings?tab=maintenance">Configurações › Manutenção e versão</Link>. A restauração de backup é feita no servidor por um técnico.
            </p>
          </div>
        </Card>
      )}
    </div>
  );
}

function JobsTab() {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState<{ kind: 'retry' | 'clean' | 'run'; name: string } | null>(null);
  const f = useQueryFilters({ tab: 'jobs', job: '' }, ['job']);
  const receipt = useQuery({ queryKey: ['sa', 'system', 'job', f.values.job], queryFn: ({ signal }) => api.get<{ id: string; name: string; finishedAt: string; status: string; durationMs: number; error?: string }>(`/superadmin/system/job-runs/${f.values.job}`, undefined, { signal }), enabled: !!f.values.job });
  const queues = useQuery({ queryKey: ['sa', 'system', 'queues'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Queues>('/superadmin/system/queues', undefined, { signal }), refetchInterval: 10_000 });
  const jobs = useQuery({ queryKey: ['sa', 'system', 'jobs'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<JobDef[]>('/superadmin/system/jobs', undefined, { signal }) });
  type Outcome = { jobId?: string; ok?: boolean; error?: string; retried?: number; removed?: number };
  const m = useMutation({
    mutationFn: (c: NonNullable<typeof confirm>) =>
      c.kind === 'run'
        ? api.post<Outcome>(`/superadmin/system/jobs/${encodeURIComponent(c.name)}/run`)
        : api.post<Outcome>(`/superadmin/system/queues/${encodeURIComponent(c.name)}/${c.kind === 'retry' ? 'retry-failed' : 'clean-completed'}`),
    onMutate: (c) => toast.loading(c.kind === 'run' ? `Executando: ${jobLabel(c.name)}…` : c.kind === 'retry' ? 'Repetindo tarefas com falha…' : 'Limpando tarefas concluídas…'),
    // O desfecho vem no toast; o recibo abaixo guarda só os detalhes da execução (duração e motivo da falha).
    onSuccess: (r: Outcome | undefined, c, id) => {
      if (c.kind === 'run') {
        if (r?.ok) toast.success(`Tarefa concluída: ${jobLabel(c.name)}.`, { id });
        else toast.error(r?.jobId ? 'A tarefa falhou. Veja o motivo no comprovante da execução.' : r?.error ?? 'A tarefa falhou.', { id });
        if (r?.jobId) f.set({ tab: 'jobs', job: r.jobId }, false);
      } else toast.success(c.kind === 'retry' ? `${r?.retried ?? 0} ${r?.retried === 1 ? 'tarefa recolocada' : 'tarefas recolocadas'} na fila.` : `${r?.removed ?? 0} ${r?.removed === 1 ? 'tarefa removida' : 'tarefas removidas'}.`, { id });
      qc.invalidateQueries({ queryKey: ['sa', 'system'] });
      setConfirm(null);
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  type QRow = Queues['queues'][number];
  const qCols: Column<QRow>[] = [
    { key: 'name', header: 'Fila', render: (r) => (r.name === 'orvya' ? 'Fila principal' : r.name) },
    { key: 'waiting', header: 'Aguardando', width: COLUMN_WIDTH.number, align: 'right', render: (r) => r.waiting },
    { key: 'active', header: 'Em execução', width: COLUMN_WIDTH.number, align: 'right', render: (r) => r.active },
    { key: 'delayed', header: 'Agendadas', width: COLUMN_WIDTH.number, align: 'right', render: (r) => r.delayed },
    { key: 'failed', header: 'Com falha', width: COLUMN_WIDTH.number, align: 'right', render: (r) => <span className={r.failed ? 'text-destructive' : undefined}>{r.failed}</span> },
    { key: 'completed', header: 'Concluídas', width: COLUMN_WIDTH.number, align: 'right', render: (r) => r.completed },
  ];
  const jCols: Column<JobDef>[] = [
    { key: 'name', header: 'Tarefa', width: COLUMN_WIDTH.primary, render: (r) => <>{jobLabel(r.name)}{JOB_LABEL[r.name] && <Sub><code>{r.name}</code></Sub>}</> },
    { key: 'pattern', header: 'Agendamento', render: (r) => (r.pattern ? <Tooltip content={r.pattern}><span>Automática</span></Tooltip> : 'Sob demanda') },
  ];
  return (
    <div className="stack">
      {f.values.job && (receipt.isError ? <ErrorCard error={receipt.error} onRetry={receipt.refetch} /> : receipt.data ? (
        <Card compact title="Comprovante da execução">
          <span className="muted">
            {jobLabel(receipt.data.name)} · {dateTime(receipt.data.finishedAt)} · {receipt.data.durationMs} ms.{receipt.data.error ? ` Motivo: ${receipt.data.error}` : ''}
          </span>
        </Card>
      ) : <Skeleton />)}
      <Card title="Fila de tarefas">
        {queues.isError ? (
          <ErrorCard error={queues.error} onRetry={queues.refetch} />
        ) : !queues.data ? (
          <Skeleton count={2} />
        ) : (
          <>
            <Table
              caption="Fila de tarefas"
              columns={qCols}
              rows={queues.data.queues}
              rowKey={(r) => r.name}
              actions={(r) =>
                perms.canWrite ? (
                  <>
                    <Button variant="link" size="sm" disabled={!r.failed} onClick={() => setConfirm({ kind: 'retry', name: r.name })}>
                      Repetir tarefas com falha
                    </Button>
                    <Button variant="link" size="sm" disabled={!r.completed} onClick={() => setConfirm({ kind: 'clean', name: r.name })}>
                      Limpar concluídas
                    </Button>
                  </>
                ) : null
              }
            />
            {queues.data.failedJobs.length > 0 && (
              <Disclosure className="mt-5" title={`Últimas tarefas com falha (${queues.data.failedJobs.length})`}>
                <DescriptionList items={queues.data.failedJobs.map((j): [ReactNode, ReactNode] => [
                  jobLabel(j.name),
                  `${j.failedReason ?? '—'}${j.finishedOn ? ` · ${dateTime(new Date(Number(j.finishedOn)).toISOString())}` : ''}${j.attemptsMade ? ` · ${j.attemptsMade} ${j.attemptsMade === 1 ? 'tentativa' : 'tentativas'}` : ''}`,
                ])} />
              </Disclosure>
            )}
          </>
        )}
      </Card>
      <Card title="Tarefas programadas">
        {jobs.isError ? (
          <ErrorCard error={jobs.error} onRetry={jobs.refetch} />
        ) : !jobs.data ? (
          <Skeleton count={4} />
        ) : (
          <Table
            caption="Tarefas programadas"
            columns={jCols}
            rows={jobs.data}
            rowKey={(r) => r.name}
            actions={(r) =>
              perms.canWrite && r.runnable ? (
                <Button variant="link" size="sm" icon={<Icon name="play_arrow" size={14} />} onClick={() => setConfirm({ kind: 'run', name: r.name })}>
                  Executar agora
                </Button>
              ) : null
            }
          />
        )}
      </Card>
      <ActionModal
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={confirm?.kind === 'run' ? `Executar agora: ${jobLabel(confirm.name)}?` : confirm?.kind === 'retry' ? 'Repetir as tarefas com falha?' : 'Limpar as tarefas concluídas?'}
        risk="warning"
        confirmLabel="Confirmar"
        loading={m.isPending}
        onConfirm={() => confirm && m.mutate(confirm)}
      >
        <p className="m-0">{confirm?.kind === 'run' ? 'A tarefa será executada agora. Repetir não causa duplicidade.' : confirm?.kind === 'retry' ? 'As tarefas com falha voltam para a fila.' : 'Remove o registro das tarefas já concluídas; não afeta os dados da plataforma.'}</p>
      </ActionModal>
    </div>
  );
}
