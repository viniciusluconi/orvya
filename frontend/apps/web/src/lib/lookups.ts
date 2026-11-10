import { useQuery } from '@tanstack/react-query';
import type { AcOption } from '@orvya/ui';
import { api } from './api';

// Dados auxiliares compartilhados entre módulos (membros, sugestões de autocomplete).
export interface MemberLite {
  userId: string;
  name: string;
  email: string;
  profile: string;
  isAdmin: boolean;
  status: string;
}
export interface TeamLite {
  id: string;
  name: string;
  memberIds: string[];
}

export function useMembers() {
  const q = useQuery({ queryKey: ['lookups', 'members'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<MemberLite[]>('/lookups/members', undefined, { signal }), staleTime: 300_000 });
  const byId = new Map((q.data ?? []).map((m) => [m.userId, m]));
  return { ...q, members: q.data ?? [], name: (id?: string | null) => (id ? byId.get(id)?.name ?? '—' : '—') };
}

export function useTeams() {
  const q = useQuery({ queryKey: ['lookups', 'teams'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<TeamLite[]>('/lookups/teams', undefined, { signal }), staleTime: 300_000 });
  return { ...q, teams: q.data ?? [] };
}

export type SuggestType = 'contact' | 'client' | 'matter' | 'lawsuit' | 'consultation' | 'matter-or-consultation' | 'user' | 'team' | 'responsible' | 'stakeholder-role' | 'court' | 'folder' | 'action-type';

/** Loader para <Autocomplete load={suggest('contact')} />. */
export const suggest =
  (type: SuggestType, extra?: Record<string, string>) =>
  (q: string): Promise<AcOption[]> =>
    api.get<AcOption[]>('/suggest', { type, q, limit: 10, ...extra });
