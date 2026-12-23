import { useState, type ReactNode } from 'react';
import { Badge, Select } from '@orvya/ui';
import { chargeEnvironmentLabel, chargeProviderLabel, type ChargeGroup } from '@orvya/shared';
import { todayIso } from '@/lib/format';
import type { Account } from '@/modules/financial/api';
import { periodRange } from './api';
import { useUrlFilters } from '@/modules/views/useUrlFilters';
import { ChargesList, EMPTY_LIST_FILTERS, type ListFilters } from './ChargesList';
import { ChargesSummary, SummaryControls, type SummaryFilters } from './ChargesSummary';

/**
 * Cobranças: conta, exibição e período numa linha; a ação principal (`action`, "Adicionar cobrança") vai para a linha da
 * pesquisa da listagem, primeira do grupo da direita (16/12/2026; antes, à direita da linha do período), a situação das cobranças (bloco 1) e a listagem com ações (bloco 2) da conta credenciada.
 */
export default function ChargesTab({
  accounts,
  creating,
  onCreatingChange,
  action,
}: {
  accounts: Account[];
  creating: boolean;
  onCreatingChange: (creating: boolean) => void;
  action?: ReactNode;
}) {
  const [accountId, setAccountId] = useState(() => (accounts.find((a) => a.isDefault) ?? accounts[0]).id);
  const [summary, setSummary] = useState<SummaryFilters>({ period: 'this-month', chart: false });
  // Filtros da listagem na URL: a visão salva guarda e restaura todos eles.
  const url = useUrlFilters();
  const list: ListFilters = {
    status: url.get('status') as ListFilters['status'],
    billingType: url.get('billingType'),
    period: (url.get('period') || EMPTY_LIST_FILTERS.period) as ListFilters['period'],
    source: url.get('source') as ListFilters['source'],
  };
  const setList = (next: ListFilters, extra: Record<string, null> = {}) =>
    url.set({
      status: next.status,
      billingType: next.billingType,
      period: next.period === EMPTY_LIST_FILTERS.period ? null : next.period,
      source: next.source,
      ...extra,
    });
  const account = accounts.find((a) => a.id === accountId) ?? accounts[0];
  const openGroup = (status: ChargeGroup) => {
    // O cartão conta todas as cobranças da conta: a busca e "Minhas cobranças" esconderiam parte delas.
    setList({ ...EMPTY_LIST_FILTERS, status, period: summary.period }, { q: null, mine: null });
    requestAnimationFrame(() =>
      document.getElementById('charges-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    );
  };
  return (
    <div className="flex flex-col gap-6">
      <section aria-label="Situação das cobranças" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          {accounts.length > 1 && (
            <div className="w-72 max-w-full">
              <Select
                aria-label="Conta de cobrança"
                value={account.id}
                onChange={(e) => setAccountId(e.target.value)}
                options={accounts.map((a) => ({
                  value: a.id,
                  label: `${a.name} · ${chargeProviderLabel(a.chargeProvider)}`,
                }))}
              />
            </div>
          )}
          {account.chargeEnvironment && account.chargeEnvironment !== 'PRODUCTION' && (
            <Badge tone="warning">
              {chargeEnvironmentLabel(account.chargeProvider, account.chargeEnvironment)} — cobranças sem
              valor real
            </Badge>
          )}
          <SummaryControls filters={summary} onFilters={setSummary} />
        </div>
        <ChargesSummary
          accountId={account.id}
          range={periodRange(summary.period, todayIso())}
          chart={summary.chart}
          onOpenGroup={openGroup}
        />
      </section>
      <section id="charges-list" className="scroll-mt-4" aria-label="Listagem das cobranças">
        <ChargesList
          key={account.id}
          accountId={account.id}
          filters={list}
          onFilters={setList}
          creating={creating}
          setCreating={onCreatingChange}
          action={action}
        />
      </section>
    </div>
  );
}
