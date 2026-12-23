import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { withChange, type NotificationPrefs } from './notices';

interface Preferences {
  notificationPrefs: NotificationPrefs | null;
}

const KEY = ['me', 'preferences'];

/**
 * Preferências de aviso, gravadas a cada toque. Vai só o que mudou, e o servidor junta com o resto: o que foi escolhido no
 * web ou em outro aparelho não se perde.
 */
export function usePreferences() {
  const client = useQueryClient();
  const toast = useToast();
  const query = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => api.get<Preferences>('/me/preferences', undefined, { signal }),
  });
  const { mutate: save } = useMutation({
    mutationKey: KEY,
    // Uma por vez, na ordem dos toques.
    scope: { id: 'preferencias-de-aviso' },
    mutationFn: (change: NotificationPrefs) =>
      api.put<Preferences>('/me/preferences', { notificationPrefs: change }),
    onSuccess: (saved) => void client.setQueryData(KEY, saved),
    onError: (error) => void toast.error(error),
  });
  // O que ainda está sendo gravado já aparece na tela; se o servidor recusar, só aquela mudança volta atrás.
  const saving = useMutationState({
    filters: { mutationKey: KEY, status: 'pending' },
    select: (mutation) => mutation.state.variables as NotificationPrefs,
  });
  const prefs = query.data && saving.reduce(withChange, query.data.notificationPrefs ?? {});
  return { query, prefs, save };
}
