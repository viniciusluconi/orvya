import { api } from '@/lib/api';
import { confirm } from '@/lib/dialogs';
import type { RowAction } from '../ActionRow';
import { useAction } from '../useAction';
import { seatError, type OfficeMember } from './members';

/** Reativar e reenviar um convite cancelado ocupam uma vaga, e podem ser recusados por falta dela. */
const takingSeat = <T>(request: Promise<T>) =>
  request.catch((error: unknown) => {
    throw seatError(error);
  });

/**
 * O que dá para fazer com um usuário, conforme a situação dele, com as perguntas e os textos do web. `onRemoved` roda
 * depois da exclusão. As ações da própria pessoa ficam só em "Editar": o acesso dela quem encerra é outro administrador.
 */
export function useMemberActions() {
  const { busy, run } = useAction();

  const resend = (member: OfficeMember) =>
    run(
      { loading: 'Reenviando convite…', done: 'Convite reenviado.' },
      () => takingSeat(api.post(`/office/members/${member.id}/resend-invite`)),
      ['office'],
    );

  const reactivate = (member: OfficeMember) =>
    run(
      { loading: 'Reativando acesso…', done: 'Acesso reativado.' },
      () => takingSeat(api.patch(`/office/members/${member.id}`, { status: 'ACTIVE' })),
      ['office', 'lookups'],
    );

  const deactivate = async (member: OfficeMember) => {
    const confirmed = await confirm({
      title: 'Desativar usuário',
      message: `${member.name} perderá o acesso ao escritório imediatamente e suas sessões serão encerradas. Os registros dele serão mantidos.`,
      confirmLabel: 'Desativar',
      destructive: true,
    });
    if (!confirmed) return false;
    return run(
      {
        loading: 'Desativando acesso…',
        done: 'Acesso desativado. As sessões do usuário foram encerradas.',
      },
      () => api.patch(`/office/members/${member.id}`, { status: 'INACTIVE' }),
      ['office', 'lookups'],
    );
  };

  /** No servidor, cancelar o convite é desativar quem ainda não aceitou. */
  const cancelInvite = async (member: OfficeMember) => {
    const confirmed = await confirm({
      title: 'Cancelar convite',
      message: `O convite enviado para ${member.email} deixará de valer. Para liberar o acesso depois, reenvie o convite.`,
      confirmLabel: 'Cancelar convite',
      cancelLabel: 'Voltar',
      destructive: true,
    });
    if (!confirmed) return false;
    return run(
      { loading: 'Cancelando convite…', done: 'Convite cancelado.' },
      () => api.patch(`/office/members/${member.id}`, { status: 'INACTIVE' }),
      ['office', 'lookups'],
    );
  };

  const remove = async (member: OfficeMember) => {
    const confirmed = await confirm({
      title: 'Excluir usuário do escritório',
      message: `Excluir o vínculo de ${member.name} agora? O acesso será encerrado imediatamente. Os registros serão mantidos e as responsabilidades serão transferidas para um administrador. O acesso a outros escritórios será preservado.`,
      confirmLabel: 'Excluir usuário',
      destructive: true,
    });
    if (!confirmed) return false;
    return run(
      { loading: 'Excluindo usuário…', done: 'Usuário excluído do escritório.' },
      () => api.del(`/office/members/${member.id}`),
      ['office', 'lookups', 'activities', 'matters'],
    );
  };

  const actionsOf = (member: OfficeMember, onRemoved?: () => void): RowAction[] => {
    const invited = member.status === 'INVITED';
    const actions: (RowAction | false)[] = [
      (invited || member.inviteCancelled) && {
        label: 'Reenviar convite',
        short: 'Reenviar',
        icon: 'paper-plane',
        onPress: () => void resend(member),
      },
      member.status === 'INACTIVE' &&
        !member.inviteCancelled && {
          label: 'Reativar',
          icon: 'user-check',
          onPress: () => void reactivate(member),
        },
      invited &&
        !member.isMe && {
          label: 'Cancelar convite',
          short: 'Cancelar',
          icon: 'user-times',
          danger: true,
          onPress: () => void cancelInvite(member),
        },
      member.status === 'ACTIVE' &&
        !member.isMe && {
          label: 'Desativar',
          icon: 'user-times',
          danger: true,
          onPress: () => void deactivate(member),
        },
      !member.isMe && {
        label: 'Excluir usuário',
        icon: 'trash-alt',
        danger: true,
        menuOnly: true,
        onPress: () => void remove(member).then((removed) => removed && onRemoved?.()),
      },
    ];
    return actions.filter((action) => action !== false);
  };

  return { busy, actionsOf };
}
