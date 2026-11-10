import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Banner, Icon, IconButton, RadioGroup, Tabs } from '@orvya/ui';
import { CHARGE_GROUP_LABEL, CHARGE_GROUPS, formatBRL } from '@orvya/shared';
import { api } from '@/lib/api';
import { ErrorCard } from '@/components/ErrorCard';
import { addDaysIso, todayIso } from '@/lib/format';
import { cn } from '@orvya/ui/lib/utils';
import { usePerms } from '@/lib/auth';
import { useAccounts, type EntriesPage } from '../financial/api';
import { chargeAccounts, type ChargeSummary } from '@/modules/charges/api';
import { GROUP_HELP, GROUP_TONE } from '@/modules/charges/chargeGroups';
import { SummaryStatCard as StatCard } from '@/components/SummaryStatCard';
import { financialTotals } from '../financial/FinancialTotalRing';

type Period = 'DAY' | 'WEEK' | 'MONTH';
type View = 'FINANCIAL' | 'CHARGES';
const VIEWS: { key: View; label: string }[] = [{ key: 'FINANCIAL', label: 'Financeiro' }, { key: 'CHARGES', label: 'Cobranças' }];
const PERIODS: { value: Period; label: string }[] = [{ value: 'DAY', label: 'Dia' }, { value: 'WEEK', label: 'Semana' }, { value: 'MONTH', label: 'Mês' }];

const HIDDEN_VALUE = 'R$ ••••••';
const lancamentos = (n: number) => `${n} ${n === 1 ? 'lançamento' : 'lançamentos'}`;
const cobrancas = (n: number) => `${n} ${n === 1 ? 'cobrança' : 'cobranças'}`;
const contas = (n: number) => `${n} ${n === 1 ? 'conta' : 'contas'}`;
const STAT_GRID = 'm-0 grid list-none grid-cols-1 gap-4 p-0 @md:grid-cols-2 @3xl:grid-cols-4';

/** Intervalo de vencimento do período, com a semana de domingo a sábado como na agenda. */
function range(period: Period, today: string) {
  if (period === 'DAY') return { from: today, to: today };
  if (period === 'WEEK') {
    const from = addDaysIso(today, -new Date(`${today}T12:00:00Z`).getUTCDay());
    return { from, to: addDaysIso(from, 6) };
  }
  const [y, m] = today.split('-').map(Number);
  return { from: `${today.slice(0, 7)}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}

/**
 * Bloco da área de trabalho, com cards individuais e duas visões (o título acompanha a visão): Financeiro, a principal (os mesmos totais
 * de Financeiro > Lançamentos — realizado, a receber e a pagar — com vencimento no período), e Cobranças (soma das contas credenciadas num provedor de cobrança). Sem conta credenciada, a visão
 * Cobranças convida a credenciar uma conta no Asaas ou na Efí.
 */
export function ChargesOverview({ className }: { className?: string }) {
  const [view, setView] = useState<View>('FINANCIAL');
  const [period, setPeriod] = useState<Period>('WEEK');
  const [showValues, setShowValues] = useState(false);
  const perms = usePerms();
  const accounts = useAccounts();
  const credentialed = chargeAccounts(accounts.data);
  const charges = view === 'CHARGES';
  // O Financeiro é sempre o mês corrente, como na página Financeiro; o período só vale para Cobranças.
  const query = range(charges ? period : 'MONTH', todayIso());
  const summaries = useQueries({
    queries: charges
      ? credentialed.map((account) => ({
        queryKey: ['financial', 'charges', 'summary', { accountId: account.id, ...query }],
        queryFn: ({ signal }: { signal: AbortSignal }) => api.get<ChargeSummary>('/financial/charges/summary', { accountId: account.id, ...query }, { signal }),
      }))
      : [],
  });
  // Financeiro: os totais da lista de lançamentos (uma linha basta), para os valores coincidirem com Financeiro > Lançamentos.
  const entries = useQuery({
    queryKey: ['financial', 'entries', 'totals', query],
    queryFn: ({ signal }) => api.get<EntriesPage>('/financial/entries', { ...query, limit: 1 }, { signal }),
    enabled: !charges,
  });
  const totals = entries.data?.totals;
  const noAccount = charges && accounts.isSuccess && !credentialed.length;
  const loading = accounts.isLoading || (charges ? summaries.some((s) => s.isLoading) : entries.isLoading);
  const failed = accounts.isError || (charges ? summaries.some((s) => s.isError) : entries.isError);
  // Saldo de hoje das contas ativas, o mesmo das Configurações do Financeiro; não depende do mês.
  const activeAccounts = (accounts.data ?? []).filter((a) => a.isActive);
  const balance = activeAccounts.reduce((sum, a) => sum + Number(a.balance), 0);
  const forecast = activeAccounts.reduce((sum, a) => sum + Number(a.forecastBalance), 0);
  // Situações somadas entre as contas credenciadas; a participação é sobre o valor, como em Cobranças.
  const groups = CHARGE_GROUPS.map((group) => {
    let count = 0;
    let value = 0;
    let net = 0;
    for (const s of summaries) {
      const data = s.data?.groups[group];
      count += data?.count ?? 0;
      value += Number(data?.value ?? 0);
      net += Number(data?.netValue ?? 0);
    }
    return { group, count, value, net };
  });
  const totalValue = groups.reduce((sum, g) => sum + g.value, 0);
  const title = VIEWS.find((v) => v.key === view)!.label;
  // Credencia a conta padrão (ou a primeira ativa) direto; sem conta ativa, abre o cadastro de contas.
  const target = (accounts.data ?? []).filter((a) => a.isActive).sort((a, b) => Number(b.isDefault) - Number(a.isDefault))[0];
  const canCredential = perms.can('admin.access') && !perms.readOnly;
  return (
    <section className={cn('@container flex min-w-0 flex-col gap-2', className)} aria-label={title} aria-busy={loading}>
      <h2 className="sr-only">{title}</h2>
      {/* Alternância e privacidade à esquerda; o período, quando existe, à direita. */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <div className="[&_[data-slot=tabs-list]]:h-7! [&_[data-slot=tabs-list]]:p-0.5 [&_[data-slot=tabs-trigger]]:px-2 [&_[data-slot=tabs-trigger]]:py-0 [&_[data-slot=tabs-trigger]]:text-xs">
          <Tabs variant="default" value={view} onChange={setView} items={VIEWS} ariaLabel="Visão do card" />
        </div>
        {!noAccount && (
          <IconButton label={showValues ? 'Ocultar valores em reais' : 'Mostrar valores em reais'} variant="ghost" size="icon-sm" className="text-muted-foreground" aria-pressed={showValues} onClick={() => setShowValues((visible) => !visible)}>
            <Icon name={showValues ? 'visibility' : 'visibility_off'} size={18} />
          </IconButton>
        )}
        {charges && !noAccount && (
          <div role="group" aria-label="Período" className="ml-auto flex text-sm [&_[role=radiogroup]]:gap-x-3 [&_[role=radiogroup]]:gap-y-1 [&_label]:text-sm">
            <RadioGroup value={period} onChange={setPeriod} options={PERIODS} />
          </div>
        )}
      </div>
      {noAccount ? (
        <Banner
          tone="info"
          className="w-auto"
          title="Credencie uma conta para emitir cobranças"
          action={canCredential && (
            <Link to={target ? `/app/financial/accounts/${target.id}/charge-provider` : '/app/financial/settings?section=accounts'} className="inline-link text-sm">
              Credenciar conta
            </Link>
          )}
        >
          Conecte uma conta financeira ao Asaas ou à Efí Bank para emitir boletos e PIX e acompanhar aqui as cobranças recebidas, a receber e vencidas.
          {!canCredential && ' Peça a um administrador do escritório para fazer o credenciamento.'}
        </Banner>
      ) : failed ? (
        <ErrorCard
          title={`Não foi possível carregar ${charges ? 'as cobranças' : 'o financeiro'}.`}
          error={accounts.error ?? (charges ? summaries.find(summary => summary.isError)?.error : entries.error)}
          onRetry={() => {
            if (accounts.isError) void accounts.refetch();
            if (charges) summaries.filter(summary => summary.isError).forEach(summary => { void summary.refetch(); });
            else if (entries.isError) void entries.refetch();
          }}
        />
      ) : !charges ? (
        // Mesmos totais de Financeiro > Lançamentos, um card para cada.
        <ul className={STAT_GRID} aria-label="Totais do período">
          <StatCard
            title="Saldo"
            help="Saldo atual das contas financeiras ativas e o previsto com os lançamentos em aberto."
            value={showValues ? formatBRL(balance) : HIDDEN_VALUE}
            detail={showValues ? `${formatBRL(forecast)} previsto` : contas(activeAccounts.length)}
            label={`Saldo: ${contas(activeAccounts.length)}, ${showValues ? formatBRL(balance) : 'valor oculto'}`}
            textClass={balance < 0 ? 'text-destructive' : GROUP_TONE.CONFIRMED.text}
            to="/app/financial/settings?section=accounts"
            loading={loading}
          />
          {financialTotals(totals).map((t) => (
            <StatCard
              key={t.label}
              title={t.label}
              help={t.help}
              value={showValues ? formatBRL(t.value) : HIDDEN_VALUE}
              detail={lancamentos(t.count)}
              label={`${t.label}: ${lancamentos(t.count)}, ${showValues ? formatBRL(t.value) : 'valor oculto'}`}
              share={t.total ? t.count / t.total : 0}
              color={t.color}
              textClass={t.textClass}
              to="/app/financial/entries"
              loading={loading}
            />
          ))}
        </ul>
      ) : (
        <ul className={STAT_GRID} aria-label="Situação das cobranças">
          {groups.map(({ group, count, value, net }) => (
            <StatCard
              key={group}
              title={CHARGE_GROUP_LABEL[group]}
              shortTitle={group === 'PENDING' ? 'Aguardando' : undefined}
              help={GROUP_HELP[group]}
              value={showValues ? formatBRL(value) : HIDDEN_VALUE}
              detail={showValues ? `${formatBRL(net)} líquido` : cobrancas(count)}
              label={`${CHARGE_GROUP_LABEL[group]}: ${cobrancas(count)}, ${showValues ? formatBRL(value) : 'valor oculto'}`}
              share={totalValue ? value / totalValue : 0}
              color={GROUP_TONE[group].fill}
              textClass={GROUP_TONE[group].text}
              to="/app/charges"
              loading={loading}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
