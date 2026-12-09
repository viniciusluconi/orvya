import { useEffect, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { searchApiSourceUpdateSchema, type SearchApiSource } from '@orvya/shared';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Table,
  useConfirm,
  useToast,
  type Column,
  COLUMN_WIDTH,
} from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { useOperationToast, useSaPerms, type OperationTracking } from '../ui';
import {
  API_BASE,
  KEY,
  OfficialLink,
  QueryState,
  RemoveButton,
  SettingsForm,
  TestButton,
  testRow,
  useData,
  when,
  type FormField,
  type FormGroup,
  type Test,
} from './common';
const sources: Record<string, { kind: SearchApiSource; title: string; description: string; docs: string }> = {
  jusbr: {
    kind: 'JUSBR',
    title: 'JUS.BR (PDPJ)',
    description:
      'Contas da plataforma para consultas judiciais e monitoramento (CPF, senha e TOTP ou certificado digital A1). Com duas conexões, as consultas se revezam entre elas.',
    docs: 'https://portaldeservicos.pdpj.jus.br/',
  },
  djen: {
    kind: 'DJEN',
    title: 'Publicações (DJEN)',
    description:
      'Consulta pública do Comunica CNJ, usada na captura de publicações e na descoberta de processos pela OAB.',
    docs: 'https://comunica.pje.jus.br/',
  },
  'lista-diaria': {
    kind: 'CNJ_DAILY_LIST',
    title: 'Lista diária do CNJ',
    description: 'Identifica alterações nos processos monitorados pelos arquivos oficiais.',
    docs: 'https://api-processo-integracao.data-lake.pdpj.jus.br/processo-api/v2/api-docs',
  },
};
const JOB_STATE: Record<string, string> = {
  waiting: 'na fila',
  delayed: 'na fila',
  active: 'em andamento',
  completed: 'concluída',
  failed: 'falhou',
};
type Run = {
  day: string;
  status: string;
  records: number;
  matched: number;
  bytes: string;
  error: string | null;
};
type ConnectionStatus = {
  connection: number;
  configured: boolean;
  loggedIn: boolean;
  expiresAt: string | null;
  refused: string | null;
  sessions: number;
  sessionLanes: number;
  singleLaneSince: string | null;
  loggedAt: string | null;
};
type CertificateInfo = { holder?: string; document?: string | null; validTo?: string };
type Source = {
  enabled: boolean;
  configured: boolean;
  configured2?: boolean;
  identity: string | null;
  identity2?: string | null;
  config: Record<string, unknown>;
  lastTest: Test;
  lastUsedAt: string | null;
  usage: {
    intervalMs: number;
    pausedUntil: string | null;
    circuitOpenUntil: string | null;
    inFlight: number;
    accessBlockedStatus: number | null;
  } | null;
  info: {
    session: Record<string, unknown> & { connections?: ConnectionStatus[] };
    usage: { today: number; offices: number };
  } | null;
  runs: Run[];
  secrets: Record<string, { configured: boolean; masked: string | null }>;
};
/** Campos de entrada de uma conexão (`suffix` '' = conexão 1, '2' = conexão 2): as mesmas opções nas duas. */
function connectionFields(suffix: '' | '2'): FormField[] {
  const group = suffix ? 'conn2' : 'conn1';
  const method = `authMethod${suffix}`;
  const keep = (what: string) => `Em branco, mantém ${what} atual.`;
  return [
    {
      name: method,
      label: 'Forma de entrada',
      type: 'select',
      group,
      options: [
        { value: 'PASSWORD', label: 'CPF, senha e TOTP' },
        { value: 'CERTIFICATE', label: 'Certificado digital A1' },
      ],
    },
    {
      name: `cpf${suffix}`,
      label: 'CPF da conta',
      type: 'cpf',
      group,
      hint: keep('o CPF'),
      show: (v) => v[method] === 'PASSWORD',
    },
    {
      name: `password${suffix}`,
      label: 'Senha da conta',
      type: 'password',
      group,
      hint: keep('a senha'),
      show: (v) => v[method] === 'PASSWORD',
    },
    {
      name: `certificate${suffix}`,
      label: 'Certificado A1 (.pfx ou .p12)',
      type: 'file',
      group,
      show: (v) => v[method] === 'CERTIFICATE',
    },
    {
      name: `certificatePassword${suffix}`,
      label: 'Senha do certificado',
      type: 'password',
      group,
      hint: 'Usada para abrir o arquivo; não é armazenada.',
      show: (v) => v[method] === 'CERTIFICATE',
    },
    {
      name: `totpSecret${suffix}`,
      label: 'Chave do autenticador (TOTP)',
      type: 'password',
      group,
      hint: 'Copiada do aplicativo autenticador. No certificado, só se o SSO pedir. Em branco, mantém a atual.',
    },
  ];
}
const jusbrFields: FormField[] = [
  { name: 'enabled', label: 'Integração ligada', type: 'checkbox' },
  ...connectionFields(''),
  ...connectionFields('2'),
  {
    name: 'dailyQuotaOffice',
    label: 'Consultas por escritório por dia',
    type: 'number',
    group: 'limits',
    hint: '0 = sem teto adicional.',
  },
  {
    name: 'dailyQuotaGlobal',
    label: 'Consultas da plataforma por dia',
    type: 'number',
    group: 'limits',
    hint: 'Somando as duas conexões.',
  },
  {
    name: 'pace',
    label: 'Ritmo das consultas',
    type: 'select',
    group: 'limits',
    hint: 'Um ritmo só para a plataforma, dividido entre as conexões.',
    options: [
      { value: 'FIXED', label: 'Conservador' },
      { value: 'ADAPTIVE', label: 'Adaptativo' },
    ],
  },
  {
    name: 'sessionLanes',
    label: 'Sessões simultâneas por conexão',
    type: 'select',
    group: 'limits',
    hint: 'Cada sessão nova faz um login (o titular recebe o aviso do SSO).',
    options: [1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) })),
  },
  {
    name: 'weeklyOabRerun',
    label: 'Releitura semanal pela OAB',
    type: 'select',
    group: 'limits',
    options: [
      { value: 'OFF', label: 'Desligada' },
      { value: 'ON', label: 'Ligada' },
    ],
  },
];
const REFUSAL: Record<string, string> = {
  LOGIN_REFUSED: 'login recusado',
  CERTIFICATE_REFUSED: 'certificado recusado',
  TOTP_REQUIRED: 'segundo fator exigido',
  ACTION_REQUIRED: 'ação pendente na conta',
  FORBIDDEN: 'acesso recusado pela API',
};
const maskDocument = (value?: string | null) =>
  value ? value.replace(/^(\d{3})\d+(\d{2})$/, '$1.•••.•••-$2') : null;
function certificateOf(value: unknown): CertificateInfo | null {
  return typeof value === 'object' && value !== null ? (value as CertificateInfo) : null;
}
/** Cartão de uma conexão: forma de entrada, titular, sessão no SSO e último login. */
function ConnectionCard({
  number,
  method,
  identity,
  certificate,
  status,
}: {
  number: number;
  method: string | null;
  identity: string | null;
  certificate: CertificateInfo | null;
  status: ConnectionStatus | undefined;
}) {
  const configured = !!status?.configured;
  const badge = !configured ? (
    <Badge tone={number === 1 ? 'warning' : 'neutral'}>
      {number === 1 ? 'Não configurada' : 'Não usada'}
    </Badge>
  ) : status.refused ? (
    <Badge tone="danger">Suspensa · {REFUSAL[status.refused] ?? status.refused}</Badge>
  ) : status.loggedIn ? (
    <Badge tone="success">Conectada</Badge>
  ) : (
    <Badge tone="info">Sem sessão (entra na próxima consulta)</Badge>
  );
  const cert = method === 'CERTIFICATE' ? certificate : null;
  return (
    <Card
      title={`Conexão ${number}`}
      meta={
        number === 1
          ? 'Principal: também abre a sessão do SSO usada pelos TRTs.'
          : 'Opcional: conta de outro titular, em revezamento com a 1.'
      }
      rows={[
        ['Situação', badge],
        [
          'Forma de entrada',
          !configured ? '—' : method === 'CERTIFICATE' ? 'Certificado digital A1' : 'CPF, senha e TOTP',
        ],
        [
          'Titular',
          !configured
            ? '—'
            : cert
              ? [cert.holder, maskDocument(cert.document)].filter(Boolean).join(' · ') || '—'
              : (identity ?? '—'),
        ],
        ...(cert ? [['Certificado válido até', when(cert.validTo)] as [string, string]] : []),
        [
          'Sessões com login',
          configured ? `${status.sessions} de ${status.singleLaneSince ? 1 : status.sessionLanes}` : '—',
        ],
        ['Último login', when(status?.loggedAt)],
      ]}
    />
  );
}
/** "Remover conexão 2": as consultas voltam a usar só a conexão 1. */
function RemoveConnection2() {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: () => api.put(API_BASE + '/sources/JUSBR', { removeAccount2: true }),
    onMutate: () => toast.loading('Removendo a conexão 2…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Conexão 2 removida. As consultas seguem pela conexão 1.', { id });
      qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      loading={m.isPending}
      onClick={async () => {
        if (
          await confirm({
            title: 'Remover a conexão 2?',
            message: 'As credenciais da conexão 2 serão apagadas e as consultas seguirão só pela conexão 1.',
            confirmLabel: 'Remover',
            danger: true,
          })
        )
          m.mutate();
      }}
    >
      Remover conexão 2
    </Button>
  );
}
export default function SourcePage() {
  const slug = useLocation().pathname.split('/').at(-1)!;
  return <SourceContent key={slug} slug={slug} />;
}
function SourceContent({ slug }: { slug: string }) {
  const source = sources[slug];
  const q = useData<Source>(`/sources/${source.kind}`);
  const p = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const jobId = params.get('job');
  const setJobId = (id: string) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set('job', id);
      return next;
    });
  const job = useData<{ state: string; failedReason: string | null; result: unknown }>(
    jobId ? `/jobs/${jobId}` : '/jobs/none',
    {},
    !!jobId,
    (data) => !data || !['completed', 'failed'].includes(data.state),
  );
  const restart = useMutation({
    mutationFn: () => api.post(API_BASE + `/sources/${source.kind}/restart`),
    onMutate: () => toast.loading('Reiniciando serviço…'),
    onSuccess: (_r, _v, id) => toast.success('Serviço reiniciado.', { id }),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  // A leitura roda em segundo plano: o aviso do envio acompanha a execução até o desfecho.
  const [tracking, setTracking] = useState<OperationTracking | null>(null);
  const run = useMutation({
    mutationFn: () => api.post<{ jobId: string }>(API_BASE + '/daily-list/run'),
    onMutate: () => toast.loading('Enviando leitura da lista diária…'),
    onSuccess: (r, _v, id) => {
      setTracking({ key: r.jobId, toastId: id });
      toast.loading('Lendo a lista diária…', { id });
      setJobId(r.jobId);
      qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  useOperationToast(tracking, tracking?.key === jobId ? job.data : undefined, {
    describe: (current) =>
      current.state === 'completed'
        ? { tone: 'success', message: 'Leitura da lista diária concluída.' }
        : current.state === 'failed'
          ? { tone: 'error', message: 'A leitura da lista diária falhou. Confira o histórico de leituras.' }
          : { running: 'Lendo a lista diária…' },
    whenLeaving: 'Leitura da lista diária em andamento. Acompanhe o histórico de leituras nesta página.',
    onSettled: () => {
      setTracking(null);
      qc.invalidateQueries({ queryKey: KEY });
    },
  });
  // Execução inexistente (expirou, ou foi iniciada por outro administrador): encerra o aviso e tira a execução da URL.
  useEffect(() => {
    if (!jobId || !job.isError) return;
    const message = `Não foi possível acompanhar a leitura: ${errorMessage(job.error).replace(/\.?$/, '.')} Confira o histórico de leituras.`;
    if (tracking?.key === jobId) toast.error(message, { id: tracking.toastId });
    else toast.error(message);
    setTracking(null);
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete('job');
        return next;
      },
      { replace: true },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, job.isError]);
  const columns: Column<Run>[] = [
    {
      key: 'day',
      header: 'Dia',
      width: COLUMN_WIDTH.date,
      render: (r) => r.day.slice(0, 10).split('-').reverse().join('/'),
    },
    {
      key: 'status',
      header: 'Situação',
      width: COLUMN_WIDTH.status,
      render: (r) => (
        <Badge tone={r.status === 'DONE' ? 'success' : r.status === 'FAILED' ? 'danger' : 'info'}>
          {r.status === 'DONE' ? 'Concluída' : r.status === 'FAILED' ? 'Falhou' : 'Em execução'}
        </Badge>
      ),
    },
    {
      key: 'records',
      header: 'Registros',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => r.records.toLocaleString('pt-BR'),
    },
    {
      key: 'matched',
      header: 'Monitorados encontrados',
      width: 180,
      align: 'right',
      render: (r) => r.matched.toLocaleString('pt-BR'),
    },
    { key: 'error', header: 'Detalhe', render: (r) => r.error ?? '—' },
  ];
  const account2 =
    typeof q.data?.config.account2 === 'object' && q.data.config.account2 !== null
      ? (q.data.config.account2 as { authMethod?: string; certificate?: unknown })
      : null;
  const jusbrGroups: FormGroup[] = [
    { id: 'conn1', title: 'Conexão 1', description: 'Conta principal da plataforma.' },
    {
      id: 'conn2',
      title: 'Conexão 2',
      description: q.data?.configured2
        ? 'Em revezamento com a conexão 1.'
        : 'Opcional. Conta de outro titular; com ela, as consultas se revezam entre as duas.',
      aside: q.data?.configured2 || account2 ? <RemoveConnection2 /> : undefined,
    },
    { id: 'limits', title: 'Limites e ritmo', description: 'Valem para a plataforma inteira.', wide: true },
  ];
  const fields: FormField[] =
    source.kind === 'JUSBR'
      ? jusbrFields
      : [
          { name: 'enabled', label: 'Rotina ligada', type: 'checkbox' },
          {
            name: 'extraHosts',
            label: 'Endereços adicionais dos arquivos',
            type: 'hosts',
            hint: 'Só para casos raros. Separe por vírgula; os domínios oficiais já são permitidos.',
          },
        ];
  return (
    <QueryState query={q}>
      {q.data && (
        <>
          <div className={source.kind === 'JUSBR' ? 'grid gap-4 md:grid-cols-2' : 'contents'}>
            <Card
              title={source.title}
              meta={source.description}
              action={<OfficialLink href={source.docs} label="Documentação oficial" />}
              rows={[
                [
                  'Situação',
                  <Badge
                    key="s"
                    tone={!q.data.configured ? 'warning' : q.data.enabled ? 'success' : 'neutral'}
                  >
                    {q.data.configured ? (q.data.enabled ? 'Ligada' : 'Desligada') : 'Não configurada'}
                  </Badge>,
                ],

                ['Último uso', when(q.data.lastUsedAt)],
                testRow(q.data.lastTest),
              ]}
              footer={
                <>
                  <TestButton path={`/sources/${source.kind}/test`} />
                  {p.canWrite && ['DJEN', 'JUSBR'].includes(source.kind) && (
                    <Button
                      variant="outline"
                      loading={restart.isPending}
                      onClick={async () => {
                        if (
                          await confirm({
                            title: `Reiniciar ${source.title}?`,
                            message:
                              'O cliente será reiniciado; leituras em andamento podem ser interrompidas.',
                            confirmLabel: 'Reiniciar',
                          })
                        )
                          restart.mutate();
                      }}
                    >
                      Reiniciar serviço
                    </Button>
                  )}
                  {source.kind === 'JUSBR' && <RemoveButton path={`/sources/${source.kind}`} />}
                </>
              }
            />
            {source.kind === 'JUSBR' && (
              <Card
                title="Uso agora"
                rows={[
                  ['Consultas hoje', (q.data.info?.usage.today ?? 0).toLocaleString('pt-BR')],
                  ['Escritórios atendidos', (q.data.info?.usage.offices ?? 0).toLocaleString('pt-BR')],
                  [
                    'Intervalo global',
                    q.data.usage
                      ? `${(q.data.usage.intervalMs / 1000).toLocaleString('pt-BR')} s`
                      : 'Sem consultas',
                  ],
                  ['Consultas em andamento', q.data.usage?.inFlight ?? 0],
                  ['Pausa até', when(q.data.usage?.pausedUntil)],
                  ['Bloqueio por falhas até', when(q.data.usage?.circuitOpenUntil)],
                ]}
              />
            )}
          </div>
          {source.kind === 'JUSBR' && (
            <div className="grid gap-4 md:grid-cols-2">
              <ConnectionCard
                number={1}
                method={String(q.data.config.authMethod ?? 'PASSWORD')}
                identity={q.data.identity}
                certificate={certificateOf(q.data.config.certificate)}
                status={q.data.info?.session.connections?.[0]}
              />
              <ConnectionCard
                number={2}
                method={account2?.authMethod ? String(account2.authMethod) : null}
                identity={q.data.identity2 ?? null}
                certificate={certificateOf(account2?.certificate)}
                status={q.data.info?.session.connections?.[1]}
              />
            </div>
          )}
          {source.kind !== 'DJEN' && (
            <Card title="Configuração">
              <SettingsForm
                path={`/sources/${source.kind}`}
                schema={searchApiSourceUpdateSchema}
                values={
                  source.kind === 'JUSBR'
                    ? {
                        enabled: q.data.enabled,
                        authMethod: q.data.config.authMethod ?? 'PASSWORD',
                        cpf: '',
                        password: '',
                        totpSecret: '',
                        certificate: '',
                        certificatePassword: '',
                        authMethod2: account2?.authMethod ?? 'PASSWORD',
                        cpf2: '',
                        password2: '',
                        totpSecret2: '',
                        certificate2: '',
                        certificatePassword2: '',
                        dailyQuotaOffice: q.data.config.dailyQuotaOffice ?? 200,
                        dailyQuotaGlobal: q.data.config.dailyQuotaGlobal ?? 1000,
                        pace: q.data.config.pace ?? 'FIXED',
                        sessionLanes: q.data.config.sessionLanes ?? 4,
                        weeklyOabRerun: q.data.config.weeklyOabRerun ?? 'OFF',
                      }
                    : { enabled: q.data.enabled, extraHosts: q.data.config.extraHosts ?? [] }
                }
                fields={fields}
                groups={source.kind === 'JUSBR' ? jusbrGroups : undefined}
              />
            </Card>
          )}
          {source.kind === 'CNJ_DAILY_LIST' && (
            <Card
              title="Histórico de leituras"
              flush
              meta={
                jobId ? (
                  <span role="status">
                    Execução: {JOB_STATE[job.data?.state ?? 'waiting'] ?? job.data?.state}
                    {job.data?.failedReason ? ` · ${job.data.failedReason}` : ''}
                  </span>
                ) : undefined
              }
              action={
                p.canWrite && (
                  <Button
                    variant="outline"
                    size="sm"
                    loading={run.isPending}
                    disabled={!q.data.enabled}
                    onClick={() => run.mutate()}
                  >
                    Executar leitura agora
                  </Button>
                )
              }
            >
              <Table
                caption="Histórico de leituras"
                columns={columns}
                rows={q.data.runs}
                rowKey={(r) => r.day}
                empty={<EmptyState compact illustration="history" title="Nenhuma leitura registrada" />}
              />
            </Card>
          )}
        </>
      )}
    </QueryState>
  );
}
