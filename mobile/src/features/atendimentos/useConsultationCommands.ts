import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { MenuContent } from '@/components/Menu';
import { optionsMenu } from '@/components/Select';
import { useToast } from '@/components/Toast';
import { openForm } from '@/features/comum/context';
import { api } from '@/lib/api';
import { ask, confirm } from '@/lib/dialogs';
import { useRefreshAreas } from '@/lib/refresh';
import {
  WAITING_ON_LABEL,
  type ConsultationDetail,
  type ConsultationListItem,
  type ConsultationNote,
  type WaitingOn,
} from './types';

type Target = Pick<ConsultationListItem, 'id' | 'subject' | 'status' | 'waitingOn'>;

/** De quem é a vez, nas escolhas; `NONE` é sem espera. */
type Waiting = WaitingOn | 'NONE';
const WAITING_CHOICES: { value: Waiting; label: string }[] = [
  { value: 'CLIENT', label: WAITING_ON_LABEL.CLIENT },
  { value: 'OFFICE', label: WAITING_ON_LABEL.OFFICE },
  { value: 'NONE', label: 'Sem espera' },
];
const waitingOf = ({ waitingOn }: Target): Waiting => waitingOn ?? 'NONE';

export const consultationKey = (id: string) => ['consultations', id];

export const useConsultation = (id: string, enabled = true) =>
  useQuery({
    queryKey: consultationKey(id),
    queryFn: ({ signal }) => api.get<ConsultationDetail>(`/consultations/${id}`, undefined, { signal }),
    enabled,
  });

/** Ações sobre um atendimento que não abrem formulário, com as perguntas e os avisos do web. */
export function useConsultationCommands() {
  const client = useQueryClient();
  const refresh = useRefreshAreas();
  const toast = useToast();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);

  /** Um aviso só acompanha a ação, do "…ando" ao resultado; toques repetidos não repetem o pedido. */
  const run = async (loading: string, success: string, send: () => Promise<ConsultationDetail | void>) => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    const id = toast.loading(loading);
    try {
      const saved = await send();
      if (saved) client.setQueryData(consultationKey(saved.id), saved);
      toast.success(success, { id });
      return true;
    } catch (error) {
      toast.error(error, { id });
      return false;
    } finally {
      running.current = false;
      setBusy(false);
      void refresh('consultations');
    }
  };

  const changeStatus = ({ id, status }: Target) =>
    status === 'ACTIVE'
      ? run('Encerrando atendimento…', 'O atendimento foi encerrado.', () =>
          api.post<ConsultationDetail>(`/consultations/${id}/close`),
        )
      : run('Reabrindo atendimento…', 'O atendimento foi reaberto.', () =>
          api.post<ConsultationDetail>(`/consultations/${id}/reopen`),
        );

  const setWaiting = (target: Target, choice: Waiting | null) => {
    // A situação em vigor também está na lista, com a marca: tocar nela não muda nada.
    if (!choice || choice === waitingOf(target)) return;
    const waitingOn = choice === 'NONE' ? null : choice;
    void run(
      'Salvando…',
      waitingOn ? `Marcado como “${WAITING_ON_LABEL[waitingOn]}”.` : 'Espera retirada.',
      () => api.put<ConsultationDetail>(`/consultations/${target.id}/waiting`, { waitingOn }),
    );
  };

  /** Lista suspensa "De quem é a vez", com a marca na situação em vigor. */
  const waitingMenu = (target: Target): MenuContent =>
    optionsMenu({
      options: WAITING_CHOICES,
      value: waitingOf(target),
      onSelect: (choice) => setWaiting(target, choice),
    });

  /** A mesma escolha a partir do gesto da linha, onde não há botão de onde a lista saia: é uma pergunta. */
  const askWaiting = async (target: Target) => {
    const answers = WAITING_CHOICES.filter(({ value }) => value !== waitingOf(target));
    setWaiting(target, await ask({ title: 'De quem é a vez', answers }));
  };

  /** Pergunta e exclui. `onRemoved` roda antes da atualização das listas, para a tela do atendimento sair de cena. */
  const remove = async ({ id, subject }: Target, onRemoved?: () => void) => {
    const accepted = await confirm({
      title: 'Excluir atendimento?',
      message: `O atendimento "${subject}" e seus registros serão excluídos.`,
      confirmLabel: 'Excluir',
      destructive: true,
    });
    if (!accepted) return;
    await run('Excluindo atendimento…', 'O atendimento foi excluído.', async () => {
      await api.del(`/consultations/${id}`);
      onRemoved?.();
    });
  };

  const removeNote = async (id: string, note: ConsultationNote) => {
    const accepted = await confirm({
      title: 'Excluir registro?',
      message: 'Esta ação não poderá ser desfeita.',
      confirmLabel: 'Excluir',
      destructive: true,
    });
    if (accepted)
      await run('Excluindo registro…', 'Registro excluído.', () =>
        api.del<ConsultationDetail>(`/consultations/${id}/notes/${note.id}`),
      );
  };

  /** Leva os dados do atendimento para o cadastro de processo. Nada é gravado até a pessoa salvar lá. */
  const convert = async ({ id, subject }: Target) => {
    const accepted = await confirm({
      title: 'Criar processo a partir do atendimento',
      message: `Os clientes e o vínculo com “${subject}” vão para o cadastro do processo; os registros ficam neste atendimento.`,
      confirmLabel: 'Revisar novo processo',
    });
    if (accepted) openForm('/processos/novo', { consultation: { id, label: subject } });
  };

  return { busy, changeStatus, waitingMenu, askWaiting, remove, removeNote, convert };
}

export type ConsultationCommands = ReturnType<typeof useConsultationCommands>;
