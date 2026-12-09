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
  const q = useQuery({
    queryKey: ['lookups', 'members'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<MemberLite[]>('/lookups/members', undefined, { signal }),
    staleTime: 300_000,
  });
  const byId = new Map((q.data ?? []).map((m) => [m.userId, m]));
  return {
    ...q,
    members: q.data ?? [],
    name: (id?: string | null) => (id ? (byId.get(id)?.name ?? '—') : '—'),
  };
}

/** "1.1.10" × "1.1.4" por partes numéricas: negativo, zero ou positivo. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((part) => Number.parseInt(part, 10) || 0);
  const pb = b.split('.').map((part) => Number.parseInt(part, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
}

/**
 * A API em execução (`GET /version`) é desta versão ou mais nova. Em produção o frontend entra no ar antes do backend
 * (Vite com HMR; o backend só muda na release): um campo ou tela que depende de uma rota nova espera a versão que a traz,
 * em vez de enviar dados que a API anterior descartaria. Sem resposta, vale como versão anterior.
 */
export function useBackendSince(version: string): boolean {
  const q = useQuery({
    queryKey: ['public', 'version'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{ version: string }>('/version', undefined, { signal }),
    retry: false,
    staleTime: 300_000,
  });
  return typeof q.data?.version === 'string' && compareVersions(q.data.version, version) >= 0;
}

export function useTeams() {
  const q = useQuery({
    queryKey: ['lookups', 'teams'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<TeamLite[]>('/lookups/teams', undefined, { signal }),
    staleTime: 300_000,
  });
  return { ...q, teams: q.data ?? [] };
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

/** Loader para <Autocomplete load={suggest('contact')} />. */
export const suggest =
  (type: SuggestType, extra?: Record<string, string>) =>
  (q: string): Promise<AcOption[]> =>
    api.get<AcOption[]>('/suggest', { type, q, limit: 10, ...extra });
