import { useState } from 'react';
import type { HearingSuggestionVote, MovementHearingSuggestion } from '@orvya/shared';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { haptics } from '@/lib/haptics';
import { useRefreshAreas } from '@/lib/refresh';
import { suggestionPath, type SuggestionOrigin } from './hearing';

/**
 * Votos que ajustam as próximas sugestões do escritório. Repetir o voto o desfaz; o negativo esconde a sugestão, com a
 * opção de desfazer no aviso.
 */
export function useSuggestionVotes(origin: SuggestionOrigin) {
  const toast = useToast();
  const refresh = useRefreshAreas();
  const [pending, setPending] = useState(false);
  const path = (movementId: string) => `${suggestionPath(origin, movementId)}/feedback`;

  const undo = async (movementId: string) => {
    try {
      await api.del(path(movementId));
      await refresh('alerts');
    } catch (error) {
      toast.error(error);
    }
  };

  const vote = async ({ movementId, feedback }: MovementHearingSuggestion, value: HearingSuggestionVote) => {
    if (pending) return;
    setPending(true);
    haptics.tap();
    try {
      if (feedback === value) await api.del(path(movementId));
      else await api.post(path(movementId), { vote: value });
      if (feedback !== value && value === 'UP')
        toast.success('Obrigado! A sugestão foi marcada como correta.');
      if (feedback !== value && value === 'DOWN')
        toast.success('Sugestão marcada como incorreta. Ela não será exibida novamente.', {
          action: { label: 'Desfazer', onPress: () => void undo(movementId) },
        });
      await refresh('alerts');
    } catch (error) {
      toast.error(error);
    } finally {
      setPending(false);
    }
  };

  return { vote, pending };
}
