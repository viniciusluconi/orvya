import { api } from '@/lib/api';
import { confirm } from '@/lib/dialogs';
import { useAction } from '../useAction';
import type { OfficeTeam } from './teams';

/** Exclui uma equipe, com a pergunta do web. O servidor recusa a que ainda responde por atividades ou processos. */
export function useTeamRemoval() {
  const { busy, run } = useAction();
  const remove = async (team: OfficeTeam): Promise<boolean> => {
    const confirmed = await confirm({
      title: 'Excluir equipe',
      message: `Os processos com acesso "Equipe" deixarão de estar vinculados a ${team.name}.`,
      confirmLabel: 'Excluir',
      destructive: true,
    });
    if (!confirmed) return false;
    return run(
      { loading: 'Excluindo equipe…', done: 'A equipe foi excluída.' },
      () => api.del(`/office/teams/${team.id}`),
      ['office', 'lookups', 'matters'],
    );
  };
  return { busy, remove };
}
