import { useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { confirm, showMenu, type MenuAction } from '@/lib/dialogs';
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
      const option = (label: string, scope: Scope): MenuAction => ({
        label,
        destructive: true,
        onPress: () => void removeWith(entry, scope),
      });
      showMenu(
        [option('Somente este lançamento', 'this'), option('Este e os próximos em aberto', 'following')],
        {
          title: 'Excluir lançamento recorrente',
          // O menu do iPhone corta textos longos: o aviso de que a série acaba fica aqui, e não na opção.
          message:
            'Este lançamento faz parte de uma série mensal. O que deseja excluir? Com os próximos em aberto, a série é encerrada.',
        },
      );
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
    /** As ações liberadas numa linha da lista, para o toque longo e para o VoiceOver. */
    menuOf: (entry: Entry): MenuAction[] => {
      const can = entryAbilities(entry, readOnly);
      return [
        // Os dados da cobrança ficam no alto do lançamento.
        { label: 'Ver cobrança', hidden: !hasCharge(entry), onPress: () => open(entry) },
        { label: settleLabel(entry.direction), hidden: !can.settle, onPress: () => settle(entry) },
        { label: 'Desfazer baixa', hidden: !can.unsettle, onPress: () => void unsettle(entry) },
        { label: 'Editar', hidden: !can.edit, onPress: () => edit(entry) },
        { label: 'Excluir', hidden: !can.remove, destructive: true, onPress: () => void remove(entry) },
      ].filter((action) => !action.hidden);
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
