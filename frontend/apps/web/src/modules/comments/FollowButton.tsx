import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Icon, IconButton, useToast } from '@orvya/ui';
import { api, errorMessage, qs } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { followKey, useFollow, type FollowState } from './api';

/** "Seguir": recebe os avisos do responsável (andamentos, publicações, comentários, prazos e audiências). */
export function FollowButton({ entity, id }: { entity: 'MATTER' | 'CONSULTATION'; id: string }) {
  const perms = usePerms();
  const toast = useToast();
  const qc = useQueryClient();
  const state = useFollow(entity, id);
  const toggle = useMutation({
    mutationFn: (on: boolean) =>
      on
        ? api.post<FollowState>('/follows', { entity, id })
        : api.del<FollowState>(`/follows${qs({ entity, id })}`),
    onSuccess: (next, on) => {
      qc.setQueryData(followKey(entity, id), next);
      toast.success(
        on
          ? 'Você vai receber os avisos deste registro.'
          : 'Você não vai mais receber os avisos deste registro.',
      );
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (perms.readOnly || !state.data) return null;
  const following = state.data.following;
  const who = `${state.data.followers} ${state.data.followers === 1 ? 'pessoa segue' : 'pessoas seguem'}`;
  // No cabeçalho, como as demais ações: só o ícone. Seguindo, o sino fica marcado (fundo) e o rótulo oferece parar.
  return (
    <IconButton
      variant={following ? 'secondary' : 'ghost'}
      label={following ? `Deixar de seguir (${who})` : `Seguir: receber os avisos do responsável (${who})`}
      aria-pressed={following}
      disabled={toggle.isPending}
      onClick={() => toggle.mutate(!following)}
    >
      <Icon name="bell" />
    </IconButton>
  );
}
