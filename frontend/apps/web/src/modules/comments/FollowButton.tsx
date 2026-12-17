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
  // No cabeçalho, como as demais ações: só o ícone, com o estado no próprio desenho (16/12/2026; antes, o mesmo sino nos
  // dois estados, que o cinza dos botões de ícone tornava iguais). Seguindo: o sino cheio, no azul primário. Sem seguir: o
  // sino cortado, em cinza. O rótulo e a dica oferecem a troca, e o `aria-pressed` dá o estado ao leitor de tela.
  const label = following ? `Deixar de seguir (${who})` : `Seguir: receber os avisos do responsável (${who})`;
  return (
    <IconButton
      variant={following ? 'secondary' : 'ghost'}
      label={label}
      title={label}
      aria-pressed={following}
      disabled={toggle.isPending}
      onClick={() => toggle.mutate(!following)}
    >
      {following ? (
        <Icon name="bell" className="text-primary [&_svg]:fill-current" />
      ) : (
        <Icon name="bell-slash" className="text-muted-foreground" />
      )}
    </IconButton>
  );
}
