import { router, type Href } from 'expo-router';
import { usePerms } from '@/lib/auth';
import { date, money, plural } from '@/lib/format';
import { colors } from '@/theme';
import { MoneyRow, type RowAction } from './MoneyRow';
import { useRemoveFee } from './queries';
import { isOpen, percent, recordNameOf, statusOf } from './rules';
import type { Expense, Fee, FeeKind, Honorary } from './types';

const TYPE: Record<FeeKind, string> = { honoraries: 'honorario', expenses: 'despesa' };

export const feeHref = (kind: FeeKind, id: string, page = '') =>
  `/honorarios/${id}${page}?tipo=${TYPE[kind]}` as Href;

/** "Editar" e "Excluir" da linha, só no que ainda não foi faturado. */
function useFeeActions(kind: FeeKind, fee: Fee): RowAction[] {
  const { readOnly } = usePerms();
  const remove = useRemoveFee();
  if (readOnly || !isOpen(fee)) return [];
  return [
    {
      icon: 'edit',
      label: 'Editar',
      color: colors.primary,
      onPress: () => router.push(feeHref(kind, fee.id, '/editar')),
    },
    {
      icon: 'trash-alt',
      label: 'Excluir',
      color: colors.danger,
      destructive: true,
      onPress: () => void remove(kind, fee),
    },
  ];
}

interface FeeRowProps<T> {
  item: T;
  /** Dentro do próprio processo, o nome dele não se repete em cada linha. */
  inRecord?: boolean;
  last?: boolean;
}

export const successLabel = (fee: Pick<Honorary, 'kind' | 'successPct'>) =>
  fee.kind === 'SUCCESS_PERCENTAGE' && fee.successPct ? `${percent(fee.successPct)}% no êxito` : null;

export function HonoraryRow({ item, inRecord, last }: FeeRowProps<Honorary>) {
  const success = successLabel(item);
  return (
    <MoneyRow
      title={item.description}
      lines={[item.value && success, !inRecord && recordNameOf(item), item.client?.name]}
      meta={item.dueDate && `Vencimento ${date(item.dueDate)}`}
      // Antes do êxito não há valor: o percentual combinado é o que se sabe.
      value={item.value ? money(item.value) : (success ?? '—')}
      note={item.receivedValue && `Recebido ${money(item.receivedValue)}`}
      noteTone="success"
      badge={statusOf('honoraries', item.status)}
      actions={useFeeActions('honoraries', item)}
      last={last}
      onPress={() => router.push(feeHref('honoraries', item.id))}
    />
  );
}

export function ExpenseRow({ item, inRecord, last }: FeeRowProps<Expense>) {
  const files = item.attachments.length;
  return (
    <MoneyRow
      title={item.description}
      lines={[!inRecord && recordNameOf(item), item.client?.name]}
      meta={[date(item.date), files > 0 && plural(files, 'anexo', 'anexos')].filter(Boolean).join(' · ')}
      value={money(item.value)}
      badge={statusOf('expenses', item.status)}
      actions={useFeeActions('expenses', item)}
      last={last}
      onPress={() => router.push(feeHref('expenses', item.id))}
    />
  );
}
