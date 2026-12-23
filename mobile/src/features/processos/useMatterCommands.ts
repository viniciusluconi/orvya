import type { Instance } from '@orvya/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { confirm } from '@/lib/dialogs';
import { ApiError } from '@/lib/errors';
import { haptics } from '@/lib/haptics';
import { useRefreshAreas } from '@/lib/refresh';
import { patchMatter } from './queries';
import type { MatterDetail, MatterInstance } from './types';

type Target = Pick<MatterDetail, 'id' | 'title' | 'status' | 'isImportant'>;

/** Sem vaga para acompanhar: o texto geral do app fala em "função", e aqui dá para dizer qual é o limite. */
const monitorError = (error: unknown) =>
  error instanceof ApiError && error.code === 'PLAN_LIMIT_REACHED'
    ? 'O escritório atingiu o limite de processos acompanhados. Fale com o administrador.'
    : error;

/** Ações sobre um processo que não abrem formulário, com as perguntas e os avisos do web. */
export function useMatterCommands() {
  const client = useQueryClient();
  const refresh = useRefreshAreas();
  // As vagas de acompanhamento do escritório vêm com a sessão.
  const { refresh: refreshMe } = useAuth();
  const toast = useToast();

  /** Um aviso só acompanha a ação, do "…ando" ao resultado. Devolve se deu certo. */
  const run = async (
    loading: string,
    success: string,
    send: () => Promise<unknown>,
    describe: (error: unknown) => unknown = (error) => error,
  ) => {
    const id = toast.loading(loading);
    try {
      await send();
      toast.success(success, { id });
      void refresh('matters');
      return true;
    } catch (error) {
      toast.error(describe(error), { id });
      return false;
    }
  };

  const toggleImportant = async (matter: Target) => {
    const important = !matter.isImportant;
    haptics.selection();
    patchMatter(client, matter.id, { isImportant: important });
    try {
      await api.patch(`/matters/${matter.id}/important`, { important });
      void refresh('matters');
    } catch (error) {
      patchMatter(client, matter.id, { isImportant: !important });
      toast.error(error);
    }
  };

  const changeStatus = async (matter: Target) => {
    if (matter.status === 'CLOSED')
      return run('Ativando processo…', 'O processo foi ativado.', () =>
        api.post(`/matters/${matter.id}/reopen`, {}),
      );
    const accepted = await confirm({
      title: `Encerrar “${matter.title}”?`,
      message:
        'O processo será marcado como encerrado. As atividades abertas, incluindo prazos e audiências, continuam pendentes. Honorários com alerta de êxito serão sinalizados aos responsáveis.',
      confirmLabel: 'Encerrar processo',
    });
    if (!accepted) return false;
    return run('Encerrando processo…', 'O processo foi encerrado.', () =>
      api.post(`/matters/${matter.id}/close`, {}),
    );
  };

  const linkCourt = async (matter: Target) => {
    const accepted = await confirm({
      title: 'Vincular ao tribunal',
      message:
        'Os andamentos deste processo passam a ser buscados automaticamente. Cada número de processo acompanhado ocupa uma vaga do escritório.',
      confirmLabel: 'Vincular',
    });
    if (!accepted) return;
    const id = toast.loading('Vinculando processo ao tribunal…');
    try {
      const { monitorStatus } = await api.post<MatterDetail>(`/matters/${matter.id}/monitor`, {});
      if (monitorStatus === 'SUSPENDED')
        toast.warning(
          'O acompanhamento está pausado porque o limite de processos acompanhados foi atingido. Ele volta quando houver vaga.',
          { id },
        );
      else if (monitorStatus === 'FAILED')
        toast.warning('Processo não localizado no tribunal. Vamos tentar de novo automaticamente.', { id });
      else toast.success('Acompanhamento ativado. Os primeiros andamentos chegam em alguns minutos.', { id });
      void refresh('matters');
      void refreshMe();
    } catch (error) {
      toast.error(monitorError(error), { id });
    }
  };

  const unlinkCourt = async (matter: Target) => {
    const accepted = await confirm({
      title: `Desvincular “${matter.title}” do tribunal?`,
      message:
        'O acompanhamento automático deste processo e de suas instâncias será interrompido. Os andamentos já importados e as atividades cadastradas serão preservados.',
      confirmLabel: 'Desvincular do tribunal',
    });
    if (!accepted) return;
    const done = await run(
      'Desvinculando processo do tribunal…',
      'Acompanhamento automático interrompido.',
      () => api.del(`/matters/${matter.id}/monitor`),
    );
    if (done) void refreshMe();
  };

  /** Liga ou desliga o acompanhamento de um recurso ou desdobramento. */
  const toggleInstance = async (matterId: string, instance: MatterInstance) => {
    const path = `/matters/${matterId}/instances/${instance.id}/monitor`;
    const done = await (instance.isMonitored
      ? run('Desativando acompanhamento…', 'Acompanhamento desativado.', () => api.del(path))
      : run('Ativando acompanhamento…', 'Acompanhamento ativado.', () => api.post(path, {}), monitorError));
    if (done) void refreshMe();
  };

  const changeInstance = (matterId: string, instance: Instance) =>
    run('Alterando instância atual…', 'Instância atual alterada.', () =>
      api.patch(`/matters/${matterId}/current-instance`, { instance }),
    );

  /** `child`: o outro processo passa a ser apenso deste; `parent`: este passa a ser apenso do outro. */
  const attach = (matterId: string, otherId: string, as: 'child' | 'parent') =>
    run('Registrando apenso…', 'Apenso registrado.', () =>
      as === 'child'
        ? api.post(`/matters/${matterId}/attach`, { childId: otherId })
        : api.post(`/matters/${matterId}/attach-to`, { parentId: otherId }),
    );

  const detach = (matterId: string) =>
    run('Desapensando processo…', 'Processo desapensado.', () => api.del(`/matters/${matterId}/attach`));

  /** Pergunta e exclui. Sair da tela e atualizar as listas fica com `onRemoved`: o processo não pode ser buscado de novo. */
  const remove = async (matter: Target & Pick<MatterDetail, 'cnjFormatted'>, onRemoved: () => void) => {
    const accepted = await confirm({
      title: `Excluir ${matter.title}?`,
      message: [
        `${matter.cnjFormatted ? `CNJ ${matter.cnjFormatted}. ` : ''}Esta operação irá excluir o processo, prazos e audiências vinculados e as demais informações dele. Os participantes das atividades serão avisados. Contatos e atendimentos serão mantidos; documentos e processos apensados serão desvinculados. O processo fica na Lixeira por 30 dias.`,
        'Não é possível excluir processos com lançamentos financeiros vinculados.',
      ].join('\n\n'),
      confirmLabel: 'Excluir processo',
      destructive: true,
    });
    if (!accepted) return;
    const id = toast.loading('Excluindo processo…');
    try {
      await api.del(`/matters/${matter.id}`);
      toast.success('O processo foi excluído', { id });
      onRemoved();
    } catch (error) {
      toast.error(error, { id });
    }
  };

  return {
    run,
    toggleImportant,
    changeStatus,
    linkCourt,
    unlinkCourt,
    toggleInstance,
    changeInstance,
    attach,
    detach,
    remove,
  };
}

export type MatterCommands = ReturnType<typeof useMatterCommands>;
