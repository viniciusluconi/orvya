import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { LookupItem } from '@/components/Select';
import { api } from '@/lib/api';

/** Pessoa do escritório. A lista traz todas as situações: só as ativas podem ser escolhidas; as outras dão nome ao histórico. */
export interface Member {
  userId: string;
  name: string;
  email: string;
  profile: 'COORDINATOR' | 'AUTONOMOUS_LAWYER' | 'SUPERVISED_LAWYER' | 'COLLABORATOR';
  isAdmin: boolean;
  status: string;
}

export interface Team {
  id: string;
  name: string;
  memberIds: string[];
}

const NONE: never[] = [];

export function useMembers() {
  const query = useQuery({
    queryKey: ['lookups', 'members'],
    queryFn: ({ signal }) => api.get<Member[]>('/lookups/members', undefined, { signal }),
    staleTime: 300_000,
  });
  const all: Member[] = query.data ?? NONE;
  return useMemo(() => {
    const byId = new Map(all.map((member) => [member.userId, member]));
    return {
      query,
      all,
      active: all.filter((member) => member.status === 'ACTIVE'),
      /** Nome da pessoa; "—" sem pessoa ou enquanto a lista não chegou. */
      nameOf: (id?: string | null) => (id ? (byId.get(id)?.name ?? '—') : '—'),
    };
  }, [all, query]);
}

export function useTeams() {
  const query = useQuery({
    queryKey: ['lookups', 'teams'],
    queryFn: ({ signal }) => api.get<Team[]>('/lookups/teams', undefined, { signal }),
    staleTime: 300_000,
  });
  const all: Team[] = query.data ?? NONE;
  return useMemo(
    () => ({
      query,
      all,
      nameOf: (id?: string | null) => all.find((team) => team.id === id)?.name ?? '—',
    }),
    [all, query],
  );
}

export type SuggestType =
  | 'contact'
  | 'client'
  | 'matter'
  | 'lawsuit'
  | 'consultation'
  | 'matter-or-consultation'
  | 'user'
  | 'team'
  | 'responsible'
  | 'stakeholder-role'
  | 'court'
  | 'folder'
  | 'action-type';

/** Item das sugestões da API; além do nome, cada tipo traz os próprios campos (`kind`, `isClient`, `oppositeId`…). */
export interface Suggestion extends LookupItem {
  kind?: string;
  [field: string]: unknown;
}

/** Pesquisa do servidor para `LookupField`: `<LookupField {...suggest('contact')} … />`. */
export const suggest = (type: SuggestType, extra?: Record<string, string>) => ({
  queryKey: ['suggest', type, extra ?? null] as const,
  load: (term: string, signal: AbortSignal) =>
    api.get<Suggestion[]>('/suggest', { type, q: term, limit: 20, ...extra }, { signal }),
});
