import { ErrorCard, useQueryFilters } from '../ui';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { searchApiAccountUpdateSchema, searchApiCourtUpdateSchema } from '@orvya/shared';
import { BackLink, Card, EmptyState, Pagination, Table, type Column, COLUMN_WIDTH } from '@orvya/ui';
import {
  BASE,
  OfficialLink,
  PeriodSelect,
  QueryState,
  RemoveButton,
  SettingsForm,
  Status,
  TestButton,
  testRow,
  usd,
  useData,
  when,
  type FormField,
  type Page,
  type Period,
  type Test,
} from './common';
type Stats = {
  success: number;
  notFound: number;
  errors: number;
  total: number;
  costUsd: number | null;
  officesServed: number;
  duplicatesAvoided: number;
  captchaAvoided: number;
};
type Detail = {
  label: string;
  name: string;
  portalUrl: string;
  systemLabel: string;
  status: string;
  message: string;
  enabled: boolean;
  lastTest: Test;
  config: Record<string, unknown>;
  today: number;
  stats: Stats;
  grades: { grade: string; label: string; systems: { label: string; portalUrl: string }[] }[];
  usesCaptchaToken: boolean;
  account: {
    loggedAt: string | null;
    lastUsedAt: string | null;
    lastLoginAttemptAt: string | null;
    configured: boolean;
    useAccount: boolean;
    username: string | null;
    hasPassword: boolean;
    hasTotp: boolean;
    lastTest: Test;
    refused: string | null;
  } | null;
  limiter: { pausedUntil: string | null; circuitOpenUntil: string | null };
};
type Event = {
  id: string;
  createdAt: string;
  kind: string;
  grade: string;
  number: string | null;
  outcome: string;
  message: string | null;
  durationMs: number;
  captcha: string;
  fallback: string | null;
};
const fields: FormField[] = [
  { name: 'enabled', label: 'Conector ligado', type: 'checkbox' },
  { name: 'captchaAuto', label: 'CAPTCHA automático', type: 'checkbox' },
  {
    name: 'captchaTermsAccepted',
    label:
      'Aprovo os termos do portal e, no PJe, as condições da Res. CNJ 185/2013 para resolver CAPTCHA automaticamente.',
    type: 'checkbox',
    show: (v) => v.captchaAuto === true,
  },
  {
    name: 'dailyLimit',
    label: 'Limite diário de consultas',
    type: 'number',
    hint: '0 = sem teto adicional.',
  },
  { name: 'intervalSeconds', label: 'Intervalo mínimo (segundos)', type: 'number' },
  { name: 'concurrency', label: 'Consultas simultâneas', type: 'number' },
  { name: 'maxMovementPages', label: 'Máximo de páginas de andamentos', type: 'number' },
  { name: 'appellate', label: 'Consultar também o recurso e a turma recursal', type: 'checkbox' },
  {
    name: 'captchaDailyBudgetUsd',
    label: 'Orçamento diário do CAPTCHA (US$)',
    type: 'number',
    hint: 'Em branco, aplica o orçamento da plataforma.',
  },
  {
    name: 'testNumber',
    label: 'Número CNJ de referência',
    hint: 'Opcional. Usado somente nos testes de conexão.',
  },
];
export default function CourtPage() {
  const { slug = '' } = useParams();
  return <Court key={slug} slug={slug} />;
}
function Court({ slug }: { slug: string }) {
  const f = useQueryFilters({ period: '7d' });
  const period = (['24h', '7d', '30d', 'all'].includes(f.values.period) ? f.values.period : '7d') as Period;
  const setPeriod = (value: Period) => f.set({ period: value });
  const [page, setPage] = useState(1);
  const q = useData<Detail>(`/courts/${slug}`, { period });
  const events = useData<Page<Event>>(`/courts/${slug}/events`, { page, pageSize: 30 });
  const d = q.data;
  // TRTs: captcha, ritmo e login vêm da configuração única da aba TRTs (PJe-JT); aqui, só o interruptor e o processo de referência.
  const labor = /^trt\d+$/.test(slug);
  const courtFields = labor ? fields.filter((f) => f.name === 'enabled' || f.name === 'testNumber') : fields;
  const columns: Column<Event>[] = [
    {
      key: 'date',
      header: 'Quando',
      width: COLUMN_WIDTH.dateTime,
      render: (r) => <span className="whitespace-nowrap">{when(r.createdAt)}</span>,
    },
    {
      key: 'number',
      header: 'Processo',
      render: (r) =>
        r.number ? <span className="font-mono text-xs lg:whitespace-nowrap">{r.number}</span> : '—',
    },
    {
      key: 'kind',
      header: 'Finalidade',
      width: 140,
      render: (r) => (
        <span className="whitespace-nowrap">
          {(
            {
              LOOKUP: 'Busca',
              TEST: 'Teste',
              MONITORING: 'Monitoramento',
              ENRICHMENT: 'Enriquecimento',
            } as Record<string, string>
          )[r.kind] ?? r.kind}
        </span>
      ),
    },
    { key: 'grade', header: 'Grau', width: COLUMN_WIDTH.number, render: (r) => r.grade },
    {
      key: 'outcome',
      header: 'Resultado',
      width: COLUMN_WIDTH.status,
      render: (r) => <Status value={r.outcome} />,
    },
    { key: 'message', header: 'Detalhe', render: (r) => r.message ?? '—' },
    {
      key: 'duration',
      header: 'Duração',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => `${(r.durationMs / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s`,
    },
    {
      key: 'captcha',
      header: 'CAPTCHA',
      width: COLUMN_WIDTH.short,
      hideBelow: 'xl',
      render: (r) => r.captcha,
    },
    {
      key: 'fallback',
      header: 'Alternativa JUS.BR',
      hideBelow: 'xl',
      render: (r) => (r.fallback ? <Status value={r.fallback} /> : '—'),
    },
  ];
  return (
    <>
      <BackLink to={labor ? `${BASE}/trts` : BASE} label={labor ? 'TRTs (PJe-JT)' : 'Tribunais'} />
      <QueryState query={q}>
        {d && (
          <>
            <Card
              title={d.label}
              meta={`${d.name} · ${d.systemLabel}`}
              action={
                <>
                  <PeriodSelect value={period} onChange={setPeriod} />
                  <OfficialLink href={d.portalUrl} label="Portal oficial" />
                </>
              }
              rows={[
                [
                  'Situação',
                  <span key="s" className="inline-flex flex-wrap items-center justify-end gap-2">
                    <Status value={d.status} />
                    <span className="text-muted-foreground">{d.message}</span>
                  </span>,
                ],
                ['Consultas hoje', d.today.toLocaleString('pt-BR')],
                ['Sucesso no período', d.stats.success.toLocaleString('pt-BR')],
                ['Não encontrado no período', d.stats.notFound.toLocaleString('pt-BR')],
                [
                  'Erros no período',
                  <span key="e" className={d.stats.errors ? 'text-destructive' : undefined}>
                    {d.stats.errors.toLocaleString('pt-BR')}
                  </span>,
                ],
                ['Escritórios atendidos', d.stats.officesServed.toLocaleString('pt-BR')],
                ['Consultas reaproveitadas', d.stats.duplicatesAvoided.toLocaleString('pt-BR')],
                ['CAPTCHAs evitados', d.stats.captchaAvoided.toLocaleString('pt-BR')],
                [
                  'Custo no período (US$)',
                  d.stats.costUsd == null ? 'Sem custo informado' : usd(d.stats.costUsd, 4),
                ],
                ['Pausa até', when(d.limiter.pausedUntil)],
                ['Bloqueio por falhas até', when(d.limiter.circuitOpenUntil)],
                testRow(d.lastTest),
              ]}
              // Um teste por instância (grau): portal, autenticação e a consulta pelo número de referência, quando definido.
              footer={d.grades.map((g) => (
                <TestButton
                  key={g.grade}
                  path={`/courts/${slug}/test`}
                  label={`Testar ${g.label} (${g.systems.map((x) => x.label).join(', ')})`}
                  body={{ grade: g.grade }}
                />
              ))}
            />
            <Card
              title="Configurações do conector"
              meta={
                labor ? 'CAPTCHA, login e ritmo ficam na configuração única da aba TRTs (PJe-JT).' : undefined
              }
            >
              <SettingsForm
                path={`/courts/${slug}`}
                schema={searchApiCourtUpdateSchema}
                values={Object.fromEntries(
                  Object.entries({ ...d.config, enabled: d.enabled, captchaTermsAccepted: false }).filter(
                    ([key]) =>
                      [
                        ...courtFields.map((f) => f.name),
                        ...(labor ? [] : ['captchaTokenReuse', 'captchaTokenMaxUses']),
                      ].includes(key),
                  ),
                )}
                fields={[
                  ...courtFields,
                  ...(d.usesCaptchaToken && !labor
                    ? [
                        {
                          name: 'captchaTokenReuse',
                          label: 'Reaproveitar token de CAPTCHA aceito',
                          type: 'checkbox' as const,
                        },
                        {
                          name: 'captchaTokenMaxUses',
                          label: 'Máximo de usos do token',
                          type: 'number' as const,
                        },
                      ]
                    : []),
                ]}
              />
            </Card>
            {d.account && (
              <>
                <Card
                  title="Acesso com conta"
                  meta={d.account.refused ?? undefined}
                  rows={[
                    [
                      'Identificação',
                      `${d.account.username ?? 'Não configurada'} · ${d.account.hasTotp ? 'com TOTP' : 'sem TOTP'}`,
                    ],
                    ['Sessão iniciada', when(d.account.loggedAt)],
                    ['Último uso da conta', when(d.account.lastUsedAt)],
                    ['Última tentativa de login', when(d.account.lastLoginAttemptAt)],
                    testRow(d.account.lastTest),
                  ]}
                  footer={
                    <>
                      <TestButton path={`/courts/${slug}/account/test`} label="Testar acesso com conta" />
                      <RemoveButton path={`/courts/${slug}/account`} label="Remover conta" />
                    </>
                  }
                />
                <Card id="acesso-com-conta" title="Configuração da conta">
                  <SettingsForm
                    schema={searchApiAccountUpdateSchema}
                    path={`/courts/${slug}/account`}
                    values={{ useAccount: d.account.useAccount, username: '', password: '', totpSecret: '' }}
                    fields={[
                      { name: 'useAccount', label: 'Consultar com a conta da plataforma', type: 'checkbox' },
                      {
                        name: 'username',
                        label: 'Usuário ou CPF/CNPJ',
                        hint: 'Em branco, mantém a identificação atual.',
                      },
                      {
                        name: 'password',
                        label: 'Senha da conta',
                        type: 'password',
                        hint: 'Em branco, mantém a atual.',
                      },
                      {
                        name: 'totpSecret',
                        label: 'Chave do autenticador (TOTP)',
                        type: 'password',
                        hint: 'Copiada do aplicativo autenticador ou do QR code.',
                      },
                    ]}
                  />
                </Card>
              </>
            )}
            <Card title="Histórico de consultas" flush>
              <Table
                caption="Histórico de consultas"
                columns={columns}
                rows={events.data?.items ?? []}
                rowKey={(r) => r.id}
                loading={!events.data && !events.isError}
                error={
                  events.isError && !events.data ? (
                    <ErrorCard error={events.error} onRetry={() => events.refetch()} />
                  ) : undefined
                }
                empty={<EmptyState compact illustration="history" title="Nenhuma consulta registrada" />}
              />
              <div className="px-5">
                <Pagination page={page} pageSize={30} total={events.data?.total ?? 0} onPage={setPage} />
              </div>
            </Card>
          </>
        )}
      </QueryState>
    </>
  );
}
