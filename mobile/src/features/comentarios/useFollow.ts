import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { IconName } from '@/components/Icon';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';

/** Seguir um processo ou atendimento: quem segue recebe os avisos do responsável. */
export interface Follow {
  /** `false` até a situação chegar e em escritório só para consulta: o botão não aparece. */
  available: boolean;
  following: boolean;
  followers: number;
  busy: boolean;
  /** Nome da ação para menus e VoiceOver ("Seguir", "Deixar de seguir"). */
  label: string;
  /** Sino para quem segue e sino cortado para quem não segue, como no web. */
  icon: IconName;
  toggle: () => void;
}

interface FollowState {
  following: boolean;
  followers: number;
}

export function useFollow(entity: 'MATTER' | 'CONSULTATION', id: string): Follow {
  const perms = usePerms();
  const toast = useToast();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const queryKey = ['comments', 'follow', entity, id];
  const { data } = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.get<FollowState>('/follows', { entity, id }, { signal }),
    enabled: !perms.readOnly,
  });
  const following = data?.following ?? false;

  const toggle = async () => {
    if (!data || running.current) return;
    running.current = true;
    setBusy(true);
    try {
      const next = following
        ? await api.del<FollowState>('/follows', undefined, { query: { entity, id } })
        : await api.post<FollowState>('/follows', { entity, id });
      client.setQueryData(queryKey, next);
      toast.success(
        next.following
          ? 'Você vai receber os avisos deste registro.'
          : 'Você não vai mais receber os avisos deste registro.',
      );
    } catch (error) {
      toast.error(error);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return {
    available: !perms.readOnly && !!data,
    following,
    followers: data?.followers ?? 0,
    busy,
    label: following ? 'Deixar de seguir' : 'Seguir',
    icon: following ? 'bell' : 'bell-slash',
    toggle: () => void toggle(),
  };
}
