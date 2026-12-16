import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** Listas com visões salvas. */
export type ViewModule = 'CONTACTS' | 'MATTERS' | 'CONSULTATIONS' | 'TASKS' | 'CHARGES';
export type ViewVisibility = 'PERSONAL' | 'TEAM' | 'OFFICE';

/** Parâmetros da URL da lista guardados na visão (filtros, colunas e ordenação). */
export type ViewParams = Record<string, string>;

export interface SavedView {
  id: string;
  module: ViewModule;
  name: string;
  visibility: ViewVisibility;
  teamId: string | null;
  teamName: string | null;
  ownerId: string;
  ownerName: string | null;
  config: { params: ViewParams };
  canEdit: boolean;
  canDelete: boolean;
}

export const VISIBILITY_LABEL: Record<ViewVisibility, string> = {
  PERSONAL: 'Só eu',
  TEAM: 'Minha equipe',
  OFFICE: 'Todo o escritório',
};

export const savedViewsKey = (module: ViewModule) => ['saved-views', module] as const;

export function useSavedViews(module: ViewModule) {
  return useQuery({
    queryKey: savedViewsKey(module),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<SavedView[]>('/saved-views', { module }, { signal }),
    staleTime: 60_000,
  });
}
