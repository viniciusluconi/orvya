import { Stack, useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { HeaderButton } from '@/components/Header';
import { SkeletonCards } from '@/components/Loading';
import { EmptyState, QueryView } from '@/components/States';
import { READ_ONLY } from '@/features/comum/readOnly';
import { usePerms } from '@/lib/auth';
import { goBack } from '@/lib/navigation';
import { space } from '@/theme';
import { ExpenseForm } from './ExpenseForm';
import { HonoraryForm } from './HonoraryForm';
import { useFee } from './queries';
import { RestrictedFees } from './RestrictedFees';
import { isOpen } from './rules';
import type { Expense, FeeKind, Honorary } from './types';

/** Quem não pode lançar só chega aqui por um link direto: a folha explica e tem por onde sair. */
function FeeFormGate({ title, children }: { title: string; children: ReactNode }) {
  const perms = usePerms();
  if (perms.can('honoraries.access') && !perms.readOnly) return children;
  return (
    <>
      <Stack.Screen options={{ title, headerLeft: Cancel }} />
      {perms.can('honoraries.access') ? (
        <EmptyState illustration="lock" {...READ_ONLY} />
      ) : (
        <RestrictedFees />
      )}
    </>
  );
}

const Cancel = () => <HeaderButton title="Cancelar" onPress={goBack} />;

/** `/honorarios/novo?tipo=honorario|exito|despesa` */
export function NewFeeScreen() {
  const { tipo } = useLocalSearchParams<{ tipo?: string }>();
  const expense = tipo === 'despesa';
  return (
    <FeeFormGate title={expense ? 'Adicionar despesa' : 'Adicionar honorário'}>
      {expense ? <ExpenseForm /> : <HonoraryForm success={tipo === 'exito'} />}
    </FeeFormGate>
  );
}

/** `/honorarios/[id]/editar?tipo=honorario|despesa` */
export function EditFeeScreen() {
  const { id, tipo } = useLocalSearchParams<{ id: string; tipo?: string }>();
  const kind = tipo === 'despesa' ? 'expenses' : 'honoraries';
  const title = kind === 'expenses' ? 'Editar despesa' : 'Editar honorário';
  return (
    <FeeFormGate title={title}>
      <EditFee id={id} kind={kind} title={title} />
    </FeeFormGate>
  );
}

function EditFee({ id, kind, title }: { id: string; kind: FeeKind; title: string }) {
  const query = useFee(kind, id);
  return (
    <>
      {/* Até o formulário abrir, a folha já tem nome e por onde sair. */}
      <Stack.Screen options={{ title, headerLeft: Cancel }} />
      <QueryView
        query={query}
        loading={
          <View style={{ padding: space.lg }}>
            <SkeletonCards cards={2} />
          </View>
        }
      >
        {(fee) =>
          !isOpen(fee) ? (
            <EmptyState
              illustration="lock"
              title="Já faturado"
              description="Para alterar, cancele a fatura antes."
            />
          ) : kind === 'expenses' ? (
            <ExpenseForm expense={fee as Expense} />
          ) : (
            <HonoraryForm honorary={fee as Honorary} />
          )
        }
      </QueryView>
    </>
  );
}
