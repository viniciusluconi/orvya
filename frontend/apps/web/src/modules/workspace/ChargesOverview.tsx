import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Banner, Icon, IconButton, Kpi, KpiRow, RadioGroup, Segmented } from '@orvya/ui';
import { CHARGE_GROUP_LABEL, CHARGE_GROUPS, formatBRL } from '@orvya/shared';
import { api } from '@/lib/api';
import { ErrorCard } from '@/components/ErrorCard';
import { addDaysIso, todayIso } from '@/lib/format';
import { cn } from '@orvya/ui/lib/utils';
import { useMe, usePerms } from '@/lib/auth';
import { useAccounts, type EntriesPage } from '../financial/api';
import { chargeAccounts, type ChargeSummary } from '@/modules/charges/api';
import { GROUP_TONE } from '@/modules/charges/chargeGroups';
import { financialTotals } from '../financial/financialTotals';

type Period = 'DAY' | 'WEEK' | 'MONTH';
type View = 'FINANCIAL' | 'CHARGES';
const VIEWS: { value: View; label: string }[] = [
  { value: 'FINANCIAL', label: 'Financeiro' },
  { value: 'CHARGES', label: 'Cobranças' },
];
const PERIODS: { value: Period; label: string }[] = [
  { value: 'DAY', label: 'Dia' },
  { value: 'WEEK', label: 'Semana' },
  { value: 'MONTH', label: 'Mês' },
];

const HIDDEN_VALUE = 'R$ ••••••';
const lancamentos = (n: number) => `${n} ${n === 1 ? 'lançamento' : 'lançamentos'}`;
const cobrancas = (n: number) => `${n} ${n === 1 ? 'cobrança' : 'cobranças'}`;
const contas = (n: number) => `${n} ${n === 1 ? 'conta' : 'contas'}`;
/** Valores diferentes em centavos: o líquido e o previsto só aparecem quando não repetem o valor ao lado. */
const differs = (a: number, b: number) => Math.round(a * 100) !== Math.round(b * 100);

function useCardPreference<T extends string>(key: string, choices: readonly T[], fallback: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(key);
      return choices.find((choice) => choice === saved) ?? fallback;
    } catch {
      return fallback;
    }
  });
  function select(next: T) {
    setValue(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      /* A escolha continua válida nesta tela. */
    }
  }
  return [value, select] as const;
}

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
  const me = useMe();
  const scope = `orvya.workspace.financial:${me.user.id}:${me.tenant?.id ?? ''}`;
  return <ChargesOverviewCard key={scope} scope={scope} className={className} />;
}

function ChargesOverviewCard({ scope, className }: { scope: string; className?: string }) {
  const [view, setView] = useCardPreference(
    `${scope}:view`,
    VIEWS.map((v) => v.value),
    'FINANCIAL',
  );
  const [period, setPeriod] = useCardPreference(
    `${scope}:period`,
    PERIODS.map((p) => p.value),
    'WEEK',
  );
  const [visibility, setVisibility] = useCardPreference(
    `${scope}:visibility`,
    ['hidden', 'visible'] as const,
    'hidden',
  );
  const showValues = visibility === 'visible';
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
          queryFn: ({ signal }: { signal: AbortSignal }) =>
            api.get<ChargeSummary>(
              '/financial/charges/summary',
              { accountId: account.id, ...query },
              { signal },
            ),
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
  const title = VIEWS.find((v) => v.value === view)!.label;
  // Credencia a conta padrão (ou a primeira ativa) direto; sem conta ativa, abre o cadastro de contas.
  const target = (accounts.data ?? [])
    .filter((a) => a.isActive)
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))[0];
  const canCredential = perms.can('admin.access') && !perms.readOnly;
  return (
    <section className={cn('flex min-w-0 flex-col gap-3', className)} aria-label={title} aria-busy={loading}>
      <h2 className="sr-only">{title}</h2>
      {/*
        Alternância e privacidade à esquerda; o período à direita. O botão de ocultar valores tem o layout do "Filtrar" e,
        como o período, ocupa sempre o seu lugar (só fica invisível quando não se aplica): trocar de aba não move nada.
      */}
      <div className="flex min-h-7 flex-wrap items-center gap-x-1 gap-y-1">
        <Segmented value={view} onChange={setView} options={VIEWS} ariaLabel="Visão do card" />
        <IconButton
          label={showValues ? 'Ocultar valores em reais' : 'Mostrar valores em reais'}
          variant="filter"
          className={cn(noAccount && 'invisible')}
          aria-pressed={showValues}
          aria-hidden={noAccount || undefined}
          tabIndex={noAccount ? -1 : undefined}
          onClick={() => setVisibility(showValues ? 'hidden' : 'visible')}
        >
          <Icon name={showValues ? 'eye' : 'eye-slash'} />
        </IconButton>
        <div
          role="group"
          aria-label="Período"
          aria-hidden={!charges || noAccount || undefined}
          inert={!charges || noAccount}
          className={cn(
            'ml-auto flex text-sm [&_[role=radiogroup]]:gap-x-3 [&_[role=radiogroup]]:gap-y-1 [&_label]:text-sm',
            (!charges || noAccount) && 'invisible',
          )}
        >
          <RadioGroup value={period} onChange={setPeriod} options={PERIODS} />
        </div>
      </div>
      {noAccount ? (
        <Banner
          tone="info"
          className="w-auto"
          title="Credencie uma conta para emitir cobranças"
          action={
            canCredential && (
              <Link
                to={
                  target
                    ? `/app/financial/accounts/${target.id}/charge-provider`
                    : '/app/financial/settings?section=accounts'
                }
                className="inline-link text-sm"
              >
                Credenciar conta
              </Link>
            )
          }
        >
          Conecte uma conta financeira ao Asaas ou à Efí Bank.
          {!canCredential && ' Peça a um administrador do escritório.'}
        </Banner>
      ) : failed ? (
        <ErrorCard
          title={`Não foi possível carregar ${charges ? 'as cobranças' : 'o financeiro'}.`}
          error={
            accounts.error ?? (charges ? summaries.find((summary) => summary.isError)?.error : entries.error)
          }
          onRetry={() => {
            if (accounts.isError) void accounts.refetch();
            if (charges)
              summaries
                .filter((summary) => summary.isError)
                .forEach((summary) => {
                  void summary.refetch();
                });
            else if (entries.isError) void entries.refetch();
          }}
        />
      ) : !charges ? (
        // Mesmos totais de Financeiro > Lançamentos, um indicador para cada.
        <KpiRow label="Totais do período">
          <Kpi
            arrow={false}
            label="Saldo"
            value={showValues ? formatBRL(balance) : HIDDEN_VALUE}
            hint={
              showValues && differs(forecast, balance)
                ? `${formatBRL(forecast)} previsto`
                : contas(activeAccounts.length)
            }
            srLabel={`Saldo: ${contas(activeAccounts.length)}, ${showValues ? formatBRL(balance) : 'valor oculto'}`}
            tone={balance < 0 ? 'danger' : GROUP_TONE.CONFIRMED.tone}
            to={perms.feature('financial') ? '/app/financial/settings?section=accounts' : undefined}
            loading={loading}
          />
          {financialTotals(totals).map((t) => (
            <Kpi
              arrow={false}
              key={t.label}
              label={t.label}
              value={showValues ? formatBRL(t.value) : HIDDEN_VALUE}
              hint={[lancamentos(t.count), t.period].filter(Boolean).join(' ')}
              srLabel={`${t.label}: ${lancamentos(t.count)}, ${showValues ? formatBRL(t.value) : 'valor oculto'}`}
              share={t.total ? t.count / t.total : 0}
              tone={t.tone}
              to="/app/financial/entries"
              loading={loading}
            />
          ))}
        </KpiRow>
      ) : (
        <KpiRow label="Situação das cobranças">
          {groups.map(({ group, count, value, net }) => (
            <Kpi
              arrow={false}
              key={group}
              label={CHARGE_GROUP_LABEL[group]}
              value={showValues ? formatBRL(value) : HIDDEN_VALUE}
              hint={showValues && differs(net, value) ? `${formatBRL(net)} líquido` : cobrancas(count)}
              srLabel={`${CHARGE_GROUP_LABEL[group]}: ${cobrancas(count)}, ${showValues ? formatBRL(value) : 'valor oculto'}`}
              share={totalValue ? value / totalValue : 0}
              tone={GROUP_TONE[group].tone}
              to="/app/charges"
              loading={loading}
            />
          ))}
        </KpiRow>
      )}
    </section>
  );
}
