import { useQueryFilters } from '../ui';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { searchApiAccountUpdateSchema, searchApiCourtUpdateSchema } from '@orvya/shared';
import { Card, DescriptionList, Pagination, Table, type Column, COLUMN_WIDTH } from '@orvya/ui';
import {
  PeriodSelect,
  QueryState,
  RemoveButton,
  SettingsForm,
  Status,
  TestButton,
  TestLine,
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
  const columns: Column<Event>[] = [
    { key: 'date', header: 'Quando', width: COLUMN_WIDTH.dateTime, render: (r) => when(r.createdAt) },
    { key: 'number', header: 'Processo', render: (r) => r.number ?? '—' },
    {
      key: 'kind',
      header: 'Finalidade', width: COLUMN_WIDTH.short,
      render: (r) =>
        ({ LOOKUP: 'Busca', TEST: 'Teste', MONITORING: 'Monitoramento', ENRICHMENT: 'Enriquecimento' })[
          r.kind
        ] ?? r.kind,
    },
    { key: 'grade', header: 'Grau', width: COLUMN_WIDTH.short, render: (r) => r.grade },
    { key: 'outcome', header: 'Resultado', width: COLUMN_WIDTH.status, render: (r) => <Status value={r.outcome} /> },
    { key: 'message', header: 'Detalhe', render: (r) => r.message ?? '—' },
    { key: 'duration', header: 'Duração', width: COLUMN_WIDTH.number, render: (r) => `${(r.durationMs / 1000).toFixed(1)} s` },
    { key: 'captcha', header: 'CAPTCHA', width: COLUMN_WIDTH.short, render: (r) => r.captcha },
    {
      key: 'fallback',
      header: 'Alternativa JUS.BR',
      render: (r) => (r.fallback ? <Status value={r.fallback} /> : '—'),
    },
  ];
  return (
    <QueryState query={q}>
      {d && (
        <>
          <Card title={d.label} meta={d.name} action={<PeriodSelect value={period} onChange={setPeriod} />}>
            <p>
              <Status value={d.status} /> · {d.message}
            </p>
            <p>
              {d.systemLabel} ·{' '}
              <a href={d.portalUrl} target="_blank" rel="noreferrer">
                Abrir portal oficial
              </a>
            </p>
            <DescriptionList
              items={[
                ['Sucesso', d.stats.success],
                ['Não encontrado', d.stats.notFound],
                ['Erros', d.stats.errors],
                ['Consultas hoje', d.today],
                ['Escritórios atendidos', d.stats.officesServed],
                ['Consultas reaproveitadas', d.stats.duplicatesAvoided],
                ['CAPTCHAs evitados', d.stats.captchaAvoided],
                ['Custo (US$)', d.stats.costUsd == null ? 'Sem custo informado' : usd(d.stats.costUsd, 4)],
                ['Pausa até', when(d.limiter.pausedUntil)],
                ['Consultas bloqueadas por falhas até', when(d.limiter.circuitOpenUntil)],
              ]}
            />
            <TestLine value={d.lastTest} />
          </Card>
          <Card title="Configurações do conector">
            <SettingsForm
              path={`/courts/${slug}`}
              schema={searchApiCourtUpdateSchema}
              values={Object.fromEntries(
                Object.entries({ ...d.config, enabled: d.enabled, captchaTermsAccepted: false }).filter(
                  ([key]) =>
                    [...fields.map((f) => f.name), 'captchaTokenReuse', 'captchaTokenMaxUses'].includes(key),
                ),
              )}
              fields={[
                ...fields,
                ...(d.usesCaptchaToken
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
          <Card title="Testar as instâncias">
            <p>
              O teste verifica o portal, a autenticação e a consulta pelo número de referência quando ele está
              definido.
            </p>
            {d.grades.map((g) => (
              <div key={g.grade} className="stack">
                <p>
                  {g.label}: {g.systems.map((s) => s.label).join(', ')}
                </p>
                <TestButton
                  path={`/courts/${slug}/test`}
                  label={`Testar ${g.label}`}
                  body={{ grade: g.grade }}
                />
              </div>
            ))}
          </Card>
          {d.account && (
            <Card id="acesso-com-conta" title="Acesso com conta">
              <p>
                Identificação: {d.account.username ?? 'Não configurada'} ·{' '}
                {d.account.hasTotp ? 'Com TOTP' : 'Sem TOTP'}
              </p>
              {d.account.refused && <p>{d.account.refused}</p>}
              <DescriptionList
                items={[
                  ['Sessão iniciada', when(d.account.loggedAt)],
                  ['Último uso da conta', when(d.account.lastUsedAt)],
                  ['Última tentativa de login', when(d.account.lastLoginAttemptAt)],
                ]}
              />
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
              <div className="row">
                <TestButton path={`/courts/${slug}/account/test`} label="Testar acesso com conta" />
                <RemoveButton path={`/courts/${slug}/account`} label="Remover conta" />
              </div>
            </Card>
          )}
          <Card title="Histórico de consultas">
            <QueryState query={events}>
              <Table caption="Histórico de consultas" columns={columns} rows={events.data?.items ?? []} rowKey={(r) => r.id} />
              <Pagination page={page} pageSize={30} total={events.data?.total ?? 0} onPage={setPage} />
            </QueryState>
          </Card>
        </>
      )}
    </QueryState>
  );
}
