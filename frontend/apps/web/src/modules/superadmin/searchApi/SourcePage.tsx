import { useEffect, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { searchApiSourceUpdateSchema, type SearchApiSource } from '@orvya/shared';
import { Banner, Button, Card, DescriptionList, Table, useConfirm, useToast, type Column, COLUMN_WIDTH } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { useOperationToast, useSaPerms, type OperationTracking } from '../ui';
import {
  API_BASE,
  KEY,
  QueryState,
  RemoveButton,
  SettingsForm,
  TestButton,
  TestLine,
  useData,
  when,
  type FormField,
  type Test,
} from './common';
const sources: Record<string, { kind: SearchApiSource; title: string; description: string; docs: string }> = {
  jusbr: {
    kind: 'JUSBR',
    title: 'JUS.BR (PDPJ)',
    description:
      'Conta única da plataforma para consultas judiciais e monitoramento. CPF, senha e TOTP ou certificado digital A1.',
    docs: 'https://portaldeservicos.pdpj.jus.br/',
  },
  datajud: {
    kind: 'DATAJUD',
    title: 'DataJud',
    description:
      'API pública do CNJ para complementar a capa e o histórico. Os dados podem estar atrasados e não incluem as partes.',
    docs: 'https://datajud-wiki.cnj.jus.br/api-publica/',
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
    description:
      'Lê os arquivos oficiais em fluxo contínuo e identifica alterações nos processos monitorados. A rotina horária recupera arquivos com falha.',
    docs: 'https://api-processo-integracao.data-lake.pdpj.jus.br/processo-api/v2/api-docs',
  },
};
const JOB_STATE: Record<string, string> = { waiting: 'na fila', delayed: 'na fila', active: 'em andamento', completed: 'concluída', failed: 'falhou' };
type Run = {
  day: string;
  status: string;
  records: number;
  matched: number;
  bytes: string;
  error: string | null;
};
type Source = {
  enabled: boolean;
  configured: boolean;
  identity: string | null;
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
  info: { session: Record<string, unknown>; usage: { today: number; offices: number } } | null;
  runs: Run[];
  secrets: Record<string, { configured: boolean; masked: string | null }>;
};
const jusbrFields: FormField[] = [
  { name: 'enabled', label: 'Integração ligada', type: 'checkbox' },
  {
    name: 'authMethod',
    label: 'Forma de entrada',
    type: 'select',
    options: [
      { value: 'PASSWORD', label: 'CPF, senha e TOTP' },
      { value: 'CERTIFICATE', label: 'Certificado digital A1' },
    ],
  },
  {
    name: 'cpf',
    label: 'CPF da conta',
    type: 'cpf',
    hint: 'Em branco, mantém o CPF atual.',
    show: (v) => v.authMethod === 'PASSWORD',
  },
  {
    name: 'password',
    label: 'Senha da conta',
    type: 'password',
    hint: 'Em branco, mantém a senha atual.',
    show: (v) => v.authMethod === 'PASSWORD',
  },
  {
    name: 'certificate',
    label: 'Certificado A1 (.pfx ou .p12)',
    type: 'file',
    show: (v) => v.authMethod === 'CERTIFICATE',
  },
  {
    name: 'certificatePassword',
    label: 'Senha do certificado',
    type: 'password',
    hint: 'Usada para abrir o arquivo; não é armazenada.',
    show: (v) => v.authMethod === 'CERTIFICATE',
  },
  {
    name: 'totpSecret',
    label: 'Chave do autenticador (TOTP)',
    type: 'password',
    hint: 'Copiada do aplicativo autenticador. Em branco, mantém a atual.',
  },
  {
    name: 'dailyQuotaOffice',
    label: 'Consultas por escritório por dia',
    type: 'number',
    hint: '0 = sem teto adicional.',
  },
  { name: 'dailyQuotaGlobal', label: 'Consultas da plataforma por dia', type: 'number' },
  {
    name: 'pace',
    label: 'Ritmo das consultas',
    type: 'select',
    options: [
      { value: 'FIXED', label: 'Conservador' },
      { value: 'ADAPTIVE', label: 'Adaptativo' },
    ],
  },
  {
    name: 'sessionLanes',
    label: 'Sessões simultâneas',
    type: 'select',
    options: [1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) })),
  },
  {
    name: 'weeklyOabRerun',
    label: 'Releitura semanal pela OAB',
    type: 'select',
    options: [
      { value: 'OFF', label: 'Desligada' },
      { value: 'ON', label: 'Ligada' },
    ],
  },
];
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
  const setJobId = (id: string) => setParams(previous => { const next = new URLSearchParams(previous); next.set('job', id); return next; });
  const job = useData<{ state: string; failedReason: string | null; result: unknown }>(
    jobId ? `/jobs/${jobId}` : '/jobs/none',
    {},
    !!jobId,
    data => !data || !['completed', 'failed'].includes(data.state),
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
    describe: (current) => (current.state === 'completed' ? { tone: 'success', message: 'Leitura da lista diária concluída.' } : current.state === 'failed' ? { tone: 'error', message: 'A leitura da lista diária falhou. Confira o histórico de leituras.' } : { running: 'Lendo a lista diária…' }),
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
    setParams(previous => { const next = new URLSearchParams(previous); next.delete('job'); return next; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, job.isError]);
  const columns: Column<Run>[] = [
    { key: 'day', header: 'Dia', width: COLUMN_WIDTH.date, render: (r) => r.day.slice(0, 10) },
    {
      key: 'status',
      header: 'Situação', width: COLUMN_WIDTH.status,
      render: (r) => (r.status === 'DONE' ? 'Concluída' : r.status === 'FAILED' ? 'Falhou' : 'Em execução'),
    },
    { key: 'records', header: 'Registros', width: COLUMN_WIDTH.number, render: (r) => r.records },
    { key: 'matched', header: 'Monitorados encontrados', width: COLUMN_WIDTH.number, render: (r) => r.matched },
    { key: 'error', header: 'Detalhe', render: (r) => r.error ?? '—' },
  ];
  return (
    <Card title={source.title}>
      <p>{source.description}</p>
      <p>
        <a href={source.docs} target="_blank" rel="noreferrer">
          Documentação oficial
        </a>
      </p>
      <QueryState query={q}>
        {q.data && (
          <>
            <DescriptionList
              items={[
                [
                  'Situação',
                  q.data.configured ? (q.data.enabled ? 'Ligada' : 'Desligada') : 'Não configurada',
                ],
                ['Identificação', q.data.identity ?? q.data.secrets.apiKey?.masked],
                ['Último uso', when(q.data.lastUsedAt)],
              ]}
            />
            <TestLine value={q.data.lastTest} />
            {source.kind !== 'DJEN' && (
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
                        dailyQuotaOffice: q.data.config.dailyQuotaOffice ?? 200,
                        dailyQuotaGlobal: q.data.config.dailyQuotaGlobal ?? 1000,
                        pace: q.data.config.pace ?? 'FIXED',
                        sessionLanes: q.data.config.sessionLanes ?? 4,
                        weeklyOabRerun: q.data.config.weeklyOabRerun ?? 'OFF',
                      }
                    : source.kind === 'DATAJUD'
                      ? { enabled: q.data.enabled, apiKey: '' }
                      : { enabled: q.data.enabled, extraHosts: q.data.config.extraHosts ?? [] }
                }
                fields={
                  source.kind === 'JUSBR'
                    ? jusbrFields
                    : source.kind === 'DATAJUD'
                      ? [
                          { name: 'enabled', label: 'Integração ligada', type: 'checkbox' },
                          {
                            name: 'apiKey',
                            label: 'Chave pública do DataJud',
                            type: 'password',
                            hint: q.data.secrets.apiKey?.configured
                              ? 'Em branco, mantém a chave atual.'
                              : 'Copie a chave vigente na wiki oficial.',
                          },
                        ]
                      : [
                          { name: 'enabled', label: 'Rotina ligada', type: 'checkbox' },
                          {
                            name: 'extraHosts',
                            label: 'Endereços adicionais dos arquivos',
                            type: 'hosts',
                            hint: 'Só para casos raros. Separe por vírgula; os domínios oficiais já são permitidos.',
                          },
                        ]
                }
              />
            )}
            <div className="row">
              <TestButton path={`/sources/${source.kind}/test`} />
              {p.canWrite && ['DJEN', 'JUSBR'].includes(source.kind) && (
                <Button variant="secondary" loading={restart.isPending} onClick={async () => { if (await confirm({ title: `Reiniciar ${source.title}?`, message: 'O cliente será reiniciado; leituras em andamento podem ser interrompidas.', confirmLabel: 'Reiniciar' })) restart.mutate(); }}>
                  Reiniciar serviço
                </Button>
              )}
              {['JUSBR', 'DATAJUD'].includes(source.kind) && (
                <RemoveButton path={`/sources/${source.kind}`} />
              )}
            </div>
            {source.kind === 'JUSBR' && (
              <Card title="Uso agora">
                <DescriptionList
                  items={[
                    ['Consultas hoje', q.data.info?.usage.today ?? 0],
                    ['Escritórios atendidos', q.data.info?.usage.offices ?? 0],
                    [
                      'Intervalo global',
                      q.data.usage ? `${q.data.usage.intervalMs / 1000} s` : 'Sem consultas',
                    ],
                    ['Consultas em andamento', q.data.usage?.inFlight ?? 0],
                    ['Pausa até', when(q.data.usage?.pausedUntil)],
                    ['Consultas bloqueadas por falhas até', when(q.data.usage?.circuitOpenUntil)],
                  ]}
                />
              </Card>
            )}
            {source.kind === 'DATAJUD' && (
              <Banner tone="gray">
                Os dados do DataJud complementam lacunas. A data da carga não comprova atualização dos
                andamentos.
              </Banner>
            )}
            {source.kind === 'CNJ_DAILY_LIST' && (
              <Card
                title="Histórico de leituras"
                action={
                  p.canWrite && (
                    <Button
                      variant="secondary"
                      loading={run.isPending}
                      disabled={!q.data.enabled}
                      onClick={() => run.mutate()}
                    >
                      Executar leitura agora
                    </Button>
                  )
                }
              >
                {jobId && (
                  <p role="status">
                    Execução: {JOB_STATE[job.data?.state ?? 'waiting'] ?? job.data?.state}
                    {job.data?.failedReason ? ` · ${job.data.failedReason}` : ''}
                  </p>
                )}
                <Table caption="Histórico de leituras" columns={columns} rows={q.data.runs} rowKey={(r) => r.day} />
              </Card>
            )}
          </>
        )}
      </QueryState>
    </Card>
  );
}
