import { useState } from 'react';
import { searchApiCaptchaUpdateSchema } from '@orvya/shared';
import { useQueryFilters } from '../ui';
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
    { key: 'at', header: 'Quando', width: COLUMN_WIDTH.dateTime, render: (r) => when(r.createdAt) },
    { key: 'court', header: 'Tribunal', render: (r) => r.court ?? '—' },
    { key: 'kind', header: 'Desafio', width: COLUMN_WIDTH.short, render: (r) => r.kind },
    { key: 'status', header: 'Situação', width: COLUMN_WIDTH.status, render: (r) => <Status value={r.status} /> },
    { key: 'cost', header: 'Custo (US$)', width: COLUMN_WIDTH.money, render: (r) => (r.costUsd == null ? 'A conferir' : usd(r.costUsd, 5)) },
    { key: 'message', header: 'Detalhe', render: (r) => r.message ?? '—' },
  ];
  return (
    <QueryState query={q}>
      {d && (
        <>
          <Card title="2Captcha" action={<PeriodSelect value={period} onChange={setPeriod} />}>
            <p>
              <Status value={d.status} /> · {d.message}
            </p>
            <DescriptionList
              items={[
                ['Chave', d.maskedKey],
                ['Saldo (US$)', d.balance != null ? usd(d.balance) : d.balanceError ?? 'Sem leitura de saldo'],
                ['Gasto hoje (US$)', usd(d.budget.spentTodayUsd)],
                ['Gasto no mês (US$)', usd(d.budget.spentMonthUsd)],
                ['Resolvidos', d.stats.solved],
                ['Falhas e recusas', d.stats.failed],
                ['Recusados pelo tribunal', d.stats.rejected],
                ['Custo no período (US$)', usd(d.stats.costUsd)],
                ['Último uso', when(d.lastUsedAt)],
              ]}
            />
            <TestLine value={d.lastTest} />
            <p>
              <a href="https://2captcha.com/" target="_blank" rel="noreferrer">
                Abrir 2Captcha
              </a>
            </p>
          </Card>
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
                { name: 'dailyBudgetUsd', label: 'Orçamento diário (US$)', type: 'number' },
                { name: 'monthlyBudgetUsd', label: 'Orçamento mensal (US$)', type: 'number' },
                {
                  name: 'enrichmentShare',
                  label: 'Orçamento para enriquecimento (%)',
                  type: 'percent',
                  hint: 'Percentual do orçamento reservado ao enriquecimento de processos.',
                },
                { name: 'lowBalanceUsd', label: 'Alerta de saldo abaixo de (US$)', type: 'number' },
              ]}
            />
            <p>
              O gasto é da plataforma. A reserva inclui tarefas pendentes e impede novas resoluções acima do
              orçamento.
            </p>
            <div className="row">
              <TestButton path="/captcha/test" label="Conferir chave e saldo" />
              <RemoveButton path="/captcha" />
            </div>
          </Card>
          <Card title="Histórico de resoluções">
            <QueryState query={solves}>
              <p className="muted">Histórico de resoluções: todas as datas. O período acima aplica-se somente aos indicadores.</p><Table caption="Histórico de resoluções" columns={columns} rows={solves.data?.items ?? []} rowKey={(r) => r.id} />
              <Pagination page={page} pageSize={30} total={solves.data?.total ?? 0} onPage={setPage} />
            </QueryState>
          </Card>
        </>
      )}
    </QueryState>
  );
}
