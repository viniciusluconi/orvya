import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useFinancialAction } from '@/features/financeiro/useFinancialAction';
import { confirm } from '@/lib/dialogs';
import { charges } from './api';
import { DueDateSheet, EmailSheet, NoteSheet } from './ChargeSheets';
import { chargeKey, fromRow } from './queries';
import type { Charge } from './types';

const pathOf = (id: string) => `/${encodeURIComponent(id)}`;
const carnetPath = (id: string) => `/carnets/${encodeURIComponent(id)}`;

type Editing =
  | { kind: 'dueDate'; charge: Charge }
  | { kind: 'email'; path: string; email: string | null }
  | { kind: 'note'; path: string };

/**
 * Alterações de uma cobrança ou de um carnê: cada uma pergunta ou abre a própria folha, grava uma por vez e atualiza as
 * telas. `panel` diz se a conta tem as rotas de detalhe. `sheet` vai no fim da tela.
 */
export function useChargeActions(accountId: string, panel: boolean) {
  const client = useQueryClient();
  const { busy, run } = useFinancialAction();
  /** A cada abertura a folha nasce de novo, sem o texto da vez anterior. */
  const [sheet, setSheet] = useState<{ id: number; open: boolean; editing: Editing } | null>(null);
  const edit = (editing: Editing) =>
    setSheet((current) => ({ id: (current?.id ?? 0) + 1, open: true, editing }));
  const close = () => setSheet((current) => current && { ...current, open: false });
  const saveAndClose = async (...[action]: Parameters<typeof run>) => {
    if (await run(action)) close();
  };

  const settle = async (charge: Charge): Promise<boolean> =>
    (await confirm({
      title: 'Marcar como paga?',
      message: 'A cobrança fica marcada como paga. Nenhum valor é movimentado na conta.',
      confirmLabel: 'Marcar como paga',
    })) &&
    run({
      loading: 'Registrando a baixa da cobrança…',
      done: 'Cobrança marcada como paga.',
      send: () => charges.post(`${pathOf(charge.id)}/settle`, { accountId }),
    });

  const cancel = async (charge: Charge, name: 'cobrança' | 'parcela' = 'cobrança'): Promise<boolean> =>
    (await confirm({
      title: `Cancelar ${name}?`,
      message: [
        charge.bankSlipUrl
          ? 'O boleto deixa de valer. Um boleto já impresso ainda pode ser pago.'
          : 'O cliente não poderá mais pagá-la.',
        charge.origin && 'O lançamento de origem deixa de ter boleto.',
      ]
        .filter(Boolean)
        .join(' '),
      confirmLabel: `Cancelar ${name}`,
      cancelLabel: 'Voltar',
      destructive: true,
    })) &&
    run({
      loading: `Cancelando ${name}…`,
      done: name === 'parcela' ? 'Parcela cancelada.' : 'Cobrança cancelada.',
      send: () => charges.del(pathOf(charge.id), { accountId }),
    });

  const cancelCarnet = async (carnetId: string): Promise<boolean> =>
    (await confirm({
      title: 'Cancelar carnê?',
      message: 'As parcelas em aberto deixam de valer. Parcelas pagas não mudam.',
      confirmLabel: 'Cancelar carnê',
      cancelLabel: 'Voltar',
      destructive: true,
    })) &&
    run({
      loading: 'Cancelando carnê…',
      done: 'Carnê cancelado.',
      send: () => charges.post(`${carnetPath(carnetId)}/cancel`, { accountId }),
    });

  const saveDueDate = async (charge: Charge, dueDate: string) => {
    if (panel) return charges.post(`${pathOf(charge.id)}/due-date`, { accountId, dueDate });
    // Sem a rota própria, a alteração leva a cobrança inteira, com os valores que ela já tem.
    const saved = await charges.put<Charge>(pathOf(charge.id), {
      accountId,
      dueDate,
      billingType: charge.billingType,
      value: charge.value,
      description: charge.description,
      interestPct: charge.interestPct ?? 0,
      fine: charge.fine ?? { type: 'PERCENTAGE', value: 0 },
      discount: charge.discount ?? { type: 'PERCENTAGE', value: 0, dueDateLimitDays: 0 },
      postalService: charge.postalService,
    });
    // A tela procura a cobrança pelo vencimento que conhece: ela precisa saber do novo antes de atualizar.
    client.setQueryData(chargeKey(accountId, saved.id), fromRow(saved));
  };

  let content: ReactNode = null;
  if (sheet) {
    const { id, open, editing } = sheet;
    const common = { open, busy, onClose: close };
    if (editing.kind === 'dueDate')
      content = (
        <DueDateSheet
          key={id}
          {...common}
          current={editing.charge.dueDate}
          onSave={(dueDate) =>
            void saveAndClose({
              loading: 'Alterando vencimento…',
              done: 'Vencimento alterado.',
              send: () => saveDueDate(editing.charge, dueDate),
            })
          }
        />
      );
    if (editing.kind === 'email')
      content = (
        <EmailSheet
          key={id}
          {...common}
          initial={editing.email}
          onSend={(email) =>
            void saveAndClose({
              loading: 'Enviando e-mail…',
              done: 'E-mail enviado.',
              send: () => charges.post(`${editing.path}/resend`, { accountId, email }),
            })
          }
        />
      );
    if (editing.kind === 'note')
      content = (
        <NoteSheet
          key={id}
          {...common}
          onSave={(description) =>
            void saveAndClose({
              loading: 'Registrando anotação…',
              done: 'Anotação registrada.',
              send: () => charges.post(`${editing.path}/notes`, { accountId, description }),
            })
          }
        />
      );
  }

  return {
    busy,
    settle,
    cancel,
    cancelCarnet,
    changeDueDate: (charge: Charge) => edit({ kind: 'dueDate', charge }),
    sendEmail: (charge: Charge, email: string | null) =>
      edit({ kind: 'email', path: pathOf(charge.id), email }),
    sendCarnetEmail: (id: string, email: string | null) =>
      edit({ kind: 'email', path: carnetPath(id), email }),
    addNote: (charge: Charge) => edit({ kind: 'note', path: pathOf(charge.id) }),
    addCarnetNote: (id: string) => edit({ kind: 'note', path: carnetPath(id) }),
    sheet: content,
  };
}
