import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { useToday } from '@/components/Calendar';
import { HeaderIcons } from '@/components/Header';
import type { MenuAction, MenuContent } from '@/components/Menu';
import { EmptyState } from '@/components/States';
import { Page } from '@/components/Surface';
import { Tabs, type TabItem } from '@/components/Tabs';
import { FeesTab } from '@/features/honorarios/FeesTab';
import { usePerms } from '@/lib/auth';
import { monthOf } from '@/lib/calendar';
import { AccountsTab } from './AccountsTab';
import { BillsTab, NO_BILL_FILTERS } from './BillsTab';
import { EntriesTab } from './EntriesTab';
import { NO_FILTERS } from './filters';

type Tab = 'lancamentos' | 'faturas' | 'honorarios' | 'despesas' | 'contas';

/** Financeiro: lançamentos, faturas, honorários, despesas e contas, conforme o acesso da pessoa e os recursos do escritório. */
export function FinancialScreen() {
  const perms = usePerms();
  const { aba } = useLocalSearchParams<{ aba?: string }>();
  const currentMonth = monthOf(useToday());
  // Mês e filtros ficam aqui para continuarem como estavam na volta de outra aba.
  const [entriesMonth, setEntriesMonth] = useState(currentMonth);
  const [entryFilters, setEntryFilters] = useState(NO_FILTERS);
  const [billsMonth, setBillsMonth] = useState(currentMonth);
  const [billFilters, setBillFilters] = useState(NO_BILL_FILTERS);

  const entries = perms.can('financial.access');
  const fees = perms.can('honoraries.access');
  const complete = entries && perms.feature('financial');
  const tabs = (
    [
      { value: 'lancamentos', label: 'Lançamentos', shown: entries },
      { value: 'faturas', label: 'Faturas', shown: complete },
      { value: 'honorarios', label: 'Honorários', shown: fees },
      { value: 'despesas', label: 'Despesas', shown: fees },
      { value: 'contas', label: 'Contas', shown: complete },
    ] satisfies (TabItem<Tab> & { shown: boolean })[]
  ).filter((item) => item.shown);
  const tab = tabs.find((item) => item.value === aba)?.value ?? tabs[0]?.value;
  const open = (next: Tab) => router.setParams({ aba: next });

  if (!tab)
    return (
      <Page grouped>
        <Stack.Screen options={{ title: 'Financeiro' }} />
        <EmptyState
          illustration="lock"
          title="Acesso restrito"
          description="Você não tem permissão para acessar o módulo financeiro. Solicite ao administrador do escritório."
        />
      </Page>
    );

  const go = (href: string) => () => router.push(href as Href);
  const honorary: MenuAction = {
    label: 'Honorário',
    icon: 'money-bill',
    onPress: go('/honorarios/novo?tipo=honorario'),
  };
  /** O "+" de cada aba. */
  const additions: Partial<Record<Tab, { label: string; menu: MenuContent }>> = {
    lancamentos: {
      label: 'Adicionar lançamento',
      menu: {
        actions: [
          { ...honorary, hidden: !fees },
          {
            label: 'Outras Entradas',
            icon: 'dollar-sign',
            onPress: go('/financeiro/lancamentos/novo?tipo=entrada'),
          },
          { label: 'Saída', icon: 'receipt', onPress: go('/financeiro/lancamentos/novo?tipo=saida') },
          {
            label: 'Transferência',
            icon: 'exchange',
            onPress: go('/financeiro/lancamentos/novo?tipo=transferencia'),
          },
        ],
      },
    },
    honorarios: { label: 'Adicionar honorário', menu: feeMenu(honorary, go) },
    despesas: { label: 'Adicionar despesa', menu: feeMenu(honorary, go) },
  };
  const add = perms.readOnly ? undefined : additions[tab];

  return (
    <Page grouped>
      <Stack.Screen
        options={{
          title: 'Financeiro',
          headerRight: () => (add ? <HeaderIcons items={[{ icon: 'plus', ...add }]} /> : null),
        }}
      />
      {tabs.length > 1 && <Tabs fixed items={tabs} value={tab} onChange={open} />}
      {tab === 'lancamentos' && (
        <EntriesTab
          month={entriesMonth}
          onMonth={setEntriesMonth}
          filters={entryFilters}
          onFilters={setEntryFilters}
          add={add}
          onBalance={complete ? () => open('contas') : undefined}
        />
      )}
      {tab === 'faturas' && (
        <BillsTab
          month={billsMonth}
          onMonth={setBillsMonth}
          filters={billFilters}
          onFilters={setBillFilters}
        />
      )}
      {tab === 'honorarios' && <FeesTab kind="honoraries" />}
      {tab === 'despesas' && <FeesTab kind="expenses" />}
      {tab === 'contas' && <AccountsTab />}
    </Page>
  );
}

const feeMenu = (honorary: MenuAction, go: (href: string) => () => void): MenuContent => ({
  actions: [
    honorary,
    {
      label: 'Honorário com % no êxito',
      icon: 'file-check',
      onPress: go('/honorarios/novo?tipo=exito'),
    },
    { label: 'Despesa', icon: 'receipt', onPress: go('/honorarios/novo?tipo=despesa') },
  ],
});
