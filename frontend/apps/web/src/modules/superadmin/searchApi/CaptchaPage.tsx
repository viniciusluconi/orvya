import { useState } from 'react';
import { searchApiCaptchaUpdateSchema } from '@orvya/shared';
import { ErrorCard, useQueryFilters } from '../ui';
import { Card, EmptyState, Pagination, Table, type Column, COLUMN_WIDTH } from '@orvya/ui';
import {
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
  type Page,
  type Period,
  type Test,
} from './common';
type Captcha = {
  status: string;
  message: string;
  enabled: boolean;
  configured: boolean;
  maskedKey: string | null;
  balance: number | null;
  balanceError: string | null;
  lastTest: Test;
  lastUsedAt: string | null;
  budget: {
    dailyBudgetUsd: number;
    monthlyBudgetUsd: number;
    enrichmentShare: number;
    lowBalanceUsd: number;
    spentTodayUsd: number;
    spentMonthUsd: number;
  };
  stats: { solved: number; failed: number; rejected: number; costUsd: number };
};
type Solve = {
  id: string;
  createdAt: string;
  court: string | null;
  kind: string;
  status: string;
  costUsd: number | null;
  message: string | null;
};
export default function CaptchaPage() {
  const f = useQueryFilters({ period: '7d' });
  const period = (['24h', '7d', '30d', 'all'].includes(f.values.period) ? f.values.period : '7d') as Period;
  const setPeriod = (value: Period) => f.set({ period: value });
  const [page, setPage] = useState(1);
  const q = useData<Captcha>('/captcha', { period });
  // O contrato do histórico não recebe período; declarar seu escopo junto à lista.
  const solves = useData<Page<Solve>>('/captcha/solves', { page, pageSize: 30 });
  const d = q.data;
  const columns: Column<Solve>[] = [
    {
      key: 'at',
      header: 'Quando',
      width: COLUMN_WIDTH.dateTime,
      render: (r) => <span className="whitespace-nowrap">{when(r.createdAt)}</span>,
    },
    { key: 'court', header: 'Tribunal', render: (r) => r.court ?? '—' },
    { key: 'kind', header: 'Desafio', width: COLUMN_WIDTH.short, render: (r) => r.kind },
    {
      key: 'status',
      header: 'Situação',
      width: COLUMN_WIDTH.status,
      render: (r) => <Status value={r.status} />,
    },
    {
      key: 'cost',
      header: 'Custo (US$)',
      width: COLUMN_WIDTH.money,
      align: 'right',
      render: (r) => (r.costUsd == null ? 'A conferir' : usd(r.costUsd, 5)),
    },
    { key: 'message', header: 'Detalhe', render: (r) => r.message ?? '—' },
  ];
  return (
    <QueryState query={q}>
      {d && (
        <>
          <Card
            title="2Captcha"
            meta={d.message}
            action={
              <>
                <PeriodSelect value={period} onChange={setPeriod} />
                <OfficialLink href="https://2captcha.com/" label="Abrir 2Captcha" />
              </>
            }
            rows={[
              ['Situação', <Status key="s" value={d.status} />],
              ['Chave', d.maskedKey],
              [
                'Saldo (US$)',
                d.balance != null ? usd(d.balance) : (d.balanceError ?? 'Sem leitura de saldo'),
              ],
              ['Gasto hoje (US$)', usd(d.budget.spentTodayUsd)],
              ['Gasto no mês (US$)', usd(d.budget.spentMonthUsd)],
              ['Resolvidos no período', d.stats.solved.toLocaleString('pt-BR')],
              ['Falhas e recusas no período', d.stats.failed.toLocaleString('pt-BR')],
              ['Recusados pelo tribunal no período', d.stats.rejected.toLocaleString('pt-BR')],
              ['Custo no período (US$)', usd(d.stats.costUsd)],
              ['Último uso', when(d.lastUsedAt)],
              testRow(d.lastTest),
            ]}
            footer={
              <>
                <TestButton path="/captcha/test" label="Conferir chave e saldo" />
                <RemoveButton path="/captcha" />
              </>
            }
          />
          <Card title="Configurações e orçamento">
            <SettingsForm
              path="/captcha"
              schema={searchApiCaptchaUpdateSchema}
              values={{
                enabled: d.enabled,
                apiKey: '',
                dailyBudgetUsd: d.budget.dailyBudgetUsd,
                monthlyBudgetUsd: d.budget.monthlyBudgetUsd,
                enrichmentShare: d.budget.enrichmentShare,
                lowBalanceUsd: d.budget.lowBalanceUsd,
              }}
              fields={[
                { name: 'enabled', label: 'Integração ligada', type: 'checkbox' },
                {
                  name: 'apiKey',
                  label: 'Chave da API',
                  type: 'password',
                  hint: 'Em branco, mantém a chave atual.',
                },
                {
                  name: 'dailyBudgetUsd',
                  label: 'Orçamento diário (US$)',
                  type: 'number',
                  hint: 'Acima dele, novas resoluções esperam.',
                },
                { name: 'monthlyBudgetUsd', label: 'Orçamento mensal (US$)', type: 'number' },
                {
                  name: 'enrichmentShare',
                  label: 'Orçamento para enriquecimento (%)',
                  type: 'percent',
                  hint: 'Parte do orçamento reservada ao enriquecimento de processos.',
                },
                { name: 'lowBalanceUsd', label: 'Alerta de saldo abaixo de (US$)', type: 'number' },
              ]}
            />
          </Card>
          <Card
            title="Histórico de resoluções"
            meta="Todas as datas; o período escolhido vale só para os números da situação."
            flush
          >
            <Table
              caption="Histórico de resoluções"
              columns={columns}
              rows={solves.data?.items ?? []}
              rowKey={(r) => r.id}
              loading={!solves.data && !solves.isError}
              error={
                solves.isError && !solves.data ? (
                  <ErrorCard error={solves.error} onRetry={() => solves.refetch()} />
                ) : undefined
              }
              empty={<EmptyState compact illustration="history" title="Nenhuma resolução registrada" />}
            />
            <div className="px-5">
              <Pagination page={page} pageSize={30} total={solves.data?.total ?? 0} onPage={setPage} />
            </div>
          </Card>
        </>
      )}
    </QueryState>
  );
}
