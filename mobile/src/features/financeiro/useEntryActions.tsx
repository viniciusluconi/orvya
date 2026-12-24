import { useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import type { MenuContent } from '@/components/Menu';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { ask, confirm } from '@/lib/dialogs';
import { ApiError } from '@/lib/errors';
import { date } from '@/lib/format';
import { hasCharge } from './charges';
import { entryAbilities, entryKey, entryTitle, settleLabel, type Entry, type EntryDetail } from './entries';
import { SettleSheet, type SettleValues } from './SettleSheet';
import { useFinancialAction } from './useFinancialAction';

type Scope = 'this' | 'following';

/**
 * O que se faz com um lançamento, na lista e no detalhe: baixa, desfazer, editar e excluir, com as perguntas e os avisos do
 * web. `sheet` precisa estar na tela para a baixa abrir.
 */
export function useEntryActions({ onRemoved }: { onRemoved?: () => void } = {}) {
  const { readOnly } = usePerms();
  const client = useQueryClient();
  const { busy, run } = useFinancialAction();
  const [settling, setSettling] = useState<Entry | null>(null);
  const [asking, setAsking] = useState(false);
  const keep = (saved: EntryDetail) => client.setQueryData(entryKey(saved.id), saved);

  const settle = (entry: Entry) => {
    setSettling(entry);
    setAsking(true);
  };

  /** Outra pessoa pode ter dado a baixa com esta tela aberta: gravar por cima trocaria a data e a conta que ela registrou. */
  const sendSettlement = async (entry: Entry, values: SettleValues) => {
    const path = `/financial/entries/${entry.id}`;
    const current = await api.get<EntryDetail>(path);
    if (!current.settled) return api.post<EntryDetail>(`${path}/settle`, values);
    setAsking(false);
    throw new ApiError(
      409,
      'ENTRY_ALREADY_SETTLED',
      `Este lançamento já foi baixado, com a data de ${date(current.settledAt)}.`,
    );
  };

  const unsettle = async (entry: Entry) => {
    const agreed = await confirm({
      title: 'Desfazer baixa deste lançamento?',
      message: [
        'O lançamento voltará a ficar em aberto e o saldo da conta será recalculado.',
        entry.direction === 'IN' && 'O dinheiro já recebido não é devolvido ao cliente.',
      ]
        .filter(Boolean)
        .join(' '),
      confirmLabel: 'Desfazer baixa',
    });
    if (!agreed) return;
    await run({
      loading: 'Desfazendo baixa…',
      done: 'Baixa desfeita.',
      send: () => api.post<EntryDetail>(`/financial/entries/${entry.id}/unsettle`),
      onDone: keep,
    });
  };

  const removeWith = (entry: Entry, scope: Scope) =>
    run({
      loading: 'Excluindo lançamento…',
      done: 'O lançamento foi excluído.',
      send: () => api.del(`/financial/entries/${entry.id}`, undefined, { query: { scope } }),
      onDone: onRemoved,
    });

  const remove = async (entry: Entry) => {
    if (entry.recurrenceGroupId && entry.recurringMonthly) {
      const scope = await ask<Scope>({
        title: 'Excluir lançamento recorrente',
        // O botão corta textos longos: o aviso de que a série acaba fica aqui, e não na resposta.
        message:
          'Este lançamento faz parte de uma série mensal. O que deseja excluir? Com os próximos em aberto, a série é encerrada.',
        answers: [
          { value: 'this', label: 'Somente este lançamento', destructive: true },
          { value: 'following', label: 'Este e os próximos em aberto', destructive: true },
        ],
      });
      if (scope) await removeWith(entry, scope);
      return;
    }
    const agreed = await confirm({
      title: entry.isTransfer ? 'Deseja excluir esta transferência?' : 'Deseja excluir este lançamento?',
      message: entry.isTransfer
        ? 'Os dois lançamentos da transferência (saída e entrada) serão excluídos.'
        : entryTitle(entry),
      confirmLabel: 'Excluir',
      destructive: true,
    });
    if (agreed) await removeWith(entry, 'this');
  };

  const open = (entry: Entry) => router.push(`/financeiro/lancamentos/${entry.id}` as Href);
  const edit = (entry: Entry) => router.push(`/financeiro/lancamentos/${entry.id}/editar` as Href);

  return {
    busy,
    run,
    open,
    settle,
    unsettle,
    edit,
    remove,
    /** O menu de uma linha da lista, com as ações liberadas. */
    menuOf: (entry: Entry): MenuContent => {
      const can = entryAbilities(entry, readOnly);
      return {
        actions: [
          // Os dados da cobrança ficam no alto do lançamento.
          { label: 'Ver cobrança', icon: 'eye', hidden: !hasCharge(entry), onPress: () => open(entry) },
          {
            label: settleLabel(entry.direction),
            icon: 'check',
            hidden: !can.settle,
            onPress: () => settle(entry),
          },
          {
            label: 'Desfazer baixa',
            icon: 'undo',
            hidden: !can.unsettle,
            onPress: () => void unsettle(entry),
          },
          { label: 'Editar', icon: 'edit', hidden: !can.edit, onPress: () => edit(entry) },
          {
            label: 'Excluir',
            icon: 'trash-alt',
            destructive: true,
            hidden: !can.remove,
            onPress: () => void remove(entry),
          },
        ],
      };
    },
    sheet: settling && (
      <SettleSheet
        open={asking}
        title={settleLabel(settling.direction)}
        confirmLabel={settling.direction === 'IN' ? 'Confirmar recebimento' : 'Confirmar pagamento'}
        account={settling.account}
        entry={settling}
        onClose={() => setAsking(false)}
        onConfirm={(values) =>
          run({
            loading: 'Registrando baixa…',
            done: 'Baixa registrada.',
            send: () => sendSettlement(settling, values),
            onDone: keep,
          })
        }
      />
    ),
  };
}

export type EntryActions = ReturnType<typeof useEntryActions>;
