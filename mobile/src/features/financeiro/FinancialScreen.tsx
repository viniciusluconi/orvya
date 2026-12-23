import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useToday } from '@/components/Calendar';
import { HeaderIcons } from '@/components/Header';
import { EmptyState } from '@/components/States';
import { Tabs, type TabItem } from '@/components/Tabs';
import { FeesTab } from '@/features/honorarios/FeesTab';
import { usePerms } from '@/lib/auth';
import { monthOf } from '@/lib/calendar';
import { showMenu, type MenuAction } from '@/lib/dialogs';
import { colors } from '@/theme';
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
      { value: 'lancamentos', label: 'Lançamentos', icon: 'exchange', shown: entries },
      { value: 'faturas', label: 'Faturas', icon: 'receipt', shown: complete },
      { value: 'honorarios', label: 'Honorários', icon: 'money-bill', shown: fees },
      { value: 'despesas', label: 'Despesas', icon: 'wallet', shown: fees },
      { value: 'contas', label: 'Contas', icon: 'landmark', shown: complete },
    ] satisfies (TabItem<Tab> & { shown: boolean })[]
  ).filter((item) => item.shown);
  const tab = tabs.find((item) => item.value === aba)?.value ?? tabs[0]?.value;
  const open = (next: Tab) => router.setParams({ aba: next });

  if (!tab)
    return (
      <View style={styles.screen}>
        <Stack.Screen options={{ title: 'Financeiro' }} />
        <EmptyState
          illustration="lock"
          title="Acesso restrito"
          description="Você não tem permissão para acessar o módulo financeiro. Solicite ao administrador do escritório."
        />
      </View>
    );

  const go = (href: string) => () => router.push(href as Href);
  const honorary: MenuAction = { label: 'Honorário', onPress: go('/honorarios/novo?tipo=honorario') };
  const menus: Partial<Record<Tab, { title: string; actions: MenuAction[] }>> = {
    lancamentos: {
      title: 'Adicionar lançamento',
      actions: [
        { ...honorary, hidden: !fees },
        { label: 'Outras Entradas', onPress: go('/financeiro/lancamentos/novo?tipo=entrada') },
        { label: 'Saída', onPress: go('/financeiro/lancamentos/novo?tipo=saida') },
        { label: 'Transferência', onPress: go('/financeiro/lancamentos/novo?tipo=transferencia') },
      ],
    },
    honorarios: { title: 'Adicionar honorário', actions: feeActions(honorary, go) },
    despesas: { title: 'Adicionar despesa', actions: feeActions(honorary, go) },
  };
  const menu = perms.readOnly ? undefined : menus[tab];
  const add = menu && (() => showMenu(menu.actions, { title: menu.title }));

  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          title: 'Financeiro',
          headerRight: () =>
            add && menu ? <HeaderIcons items={[{ icon: 'plus', label: menu.title, onPress: add }]} /> : null,
        }}
      />
      {tabs.length > 1 && <Tabs items={tabs} value={tab} onChange={open} />}
      {tab === 'lancamentos' && (
        <EntriesTab
          month={entriesMonth}
          onMonth={setEntriesMonth}
          filters={entryFilters}
          onFilters={setEntryFilters}
          onAdd={add}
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
    </View>
  );
}

const feeActions = (honorary: MenuAction, go: (href: string) => () => void): MenuAction[] => [
  honorary,
  { label: 'Honorário com % no êxito', onPress: go('/honorarios/novo?tipo=exito') },
  { label: 'Despesa', onPress: go('/honorarios/novo?tipo=despesa') },
];

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
});
