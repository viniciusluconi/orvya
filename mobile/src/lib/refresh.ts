import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

/**
 * Áreas do app. A primeira parte da chave de toda consulta é o nome da área (`['matters', id]`, `['activities', filtro]`),
 * para a atualização alcançar todas as telas que mostram aquele dado.
 */
export type Area =
  | 'activities'
  | 'alerts'
  | 'billing'
  | 'captain'
  | 'comments'
  | 'consultations'
  | 'contacts'
  | 'dashboards'
  | 'documents'
  | 'financial'
  | 'history'
  | 'holidays'
  | 'lookups'
  | 'matters'
  | 'messages'
  | 'odsign'
  | 'office'
  | 'publications'
  | 'saved-views'
  | 'tags'
  | 'task-lists'
  | 'workspace';

/** O que muda junto quando algo de uma área é gravado. */
const RELATED: Partial<Record<Area, Area[]>> = {
  activities: [
    'workspace',
    'matters',
    'consultations',
    'contacts',
    'publications',
    'dashboards',
    'task-lists',
    'alerts',
  ],
  billing: ['financial', 'matters', 'contacts'],
  consultations: ['matters', 'contacts', 'history'],
  contacts: ['lookups', 'history'],
  documents: ['matters', 'contacts', 'consultations', 'activities'],
  financial: ['billing', 'workspace', 'contacts', 'history'],
  matters: ['consultations', 'contacts', 'publications', 'workspace', 'alerts', 'history'],
  odsign: ['documents', 'contacts', 'alerts'],
  publications: ['matters', 'workspace', 'alerts'],
  tags: ['matters', 'contacts', 'consultations'],
};

/** Atualiza tudo o que mostra dados das áreas gravadas. As telas abertas buscam já; as outras, quando voltarem. */
export function refreshAreas(client: QueryClient, ...areas: Area[]): Promise<unknown> {
  const all = new Set(areas.flatMap((area) => [area, ...(RELATED[area] ?? [])]));
  return client.invalidateQueries({
    // As pesquisas dos campos (`lookup`) trazem registros de qualquer área: sem renovar, um contato recém-cadastrado não
    // apareceria nelas, e a pessoa o cadastraria de novo.
    predicate: ({ queryKey: [area] }) => area === 'lookup' || all.has(area as Area),
  });
}

/** `const refresh = useRefreshAreas(); … await api.post(…); void refresh('matters');` */
export function useRefreshAreas() {
  const client = useQueryClient();
  return useCallback((...areas: Area[]) => refreshAreas(client, ...areas), [client]);
}
