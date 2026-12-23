import { useLocalSearchParams } from 'expo-router';
import { useToday } from '@/components/Calendar';
import { useRecordContext } from '@/features/comum/context';
import { defaultAccount, useFormLists } from './accounts';
import { entryValuesOf } from './entryForm';
import { EntryForm } from './EntryForm';
import { useEntry } from './entries';
import { FormGate } from './FormGate';
import { TransferForm } from './TransferForm';

const TRANSFER_LOCKED = {
  title: 'Transferências não podem ser editadas',
  description: 'Exclua a transferência e crie outra.',
};

/** `/financeiro/lancamentos/novo?tipo=entrada|saida|transferencia`, com o contato ou o processo de onde a pessoa partiu. */
export function NewEntryScreen() {
  const { tipo } = useLocalSearchParams<{ tipo?: string }>();
  const { contact, matter } = useRecordContext();
  const today = useToday();
  const { queries, lists } = useFormLists();
  const direction = tipo === 'saida' ? 'OUT' : 'IN';
  if (tipo === 'transferencia')
    return (
      <FormGate title="Adicionar transferência" queries={queries.slice(0, 1)}>
        {() => <TransferForm accounts={lists.accounts} />}
      </FormGate>
    );
  return (
    <FormGate title={direction === 'IN' ? 'Adicionar entrada' : 'Adicionar saída'} queries={queries}>
      {() => (
        <EntryForm
          direction={direction}
          lists={lists}
          initial={{
            settled: false,
            value: null,
            description: '',
            counterpartId: contact ? { ...contact, label: contact.label || 'Contato' } : null,
            dueDate: today,
            settledAt: today,
            kind: 'STANDALONE',
            categoryId: null,
            accountId: defaultAccount(lists.accounts)?.id ?? null,
            matterId: matter ? { ...matter, label: matter.label || 'Processo' } : null,
            costCenterId: null,
            documentNumber: '',
            recurringMonthly: false,
            scope: 'this',
            files: [],
          }}
        />
      )}
    </FormGate>
  );
}

/** `/financeiro/lancamentos/[id]/editar` */
export function EditEntryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const today = useToday();
  const { queries, lists } = useFormLists();
  const query = useEntry(id);
  const entry = query.data;
  return (
    <FormGate
      title="Editar lançamento"
      queries={[query, ...queries]}
      denied={entry?.isTransfer ? TRANSFER_LOCKED : undefined}
    >
      {() =>
        entry && (
          <EntryForm
            direction={entry.direction}
            entry={entry}
            lists={lists}
            initial={entryValuesOf(entry, today)}
          />
        )
      }
    </FormGate>
  );
}
