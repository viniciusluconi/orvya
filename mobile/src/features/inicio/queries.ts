import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import type { WorkspaceCalendar, WorkspaceSummary } from '@orvya/shared';
import { signatures } from '@/features/assinaturas/service';
import type { Activity } from '@/features/atividades/types';
import { api } from '@/lib/api';
import { useCursorList, type CursorPage } from '@/lib/lists';
import { activityFilters, countCompleted } from './rules';

/** O dia entra na chave: na virada do dia os números são buscados de novo, com os anteriores na tela até lá. */
export const useSummary = (today: string) =>
  useQuery({
    queryKey: ['workspace', 'summary', today],
    queryFn: ({ signal }) => api.get<WorkspaceSummary>('/workspace/summary', undefined, { signal }),
    placeholderData: keepPreviousData,
  });

/** Compromissos em aberto por dia do mês ('AAAA-MM'). */
export const useMonthCounts = (month: string) =>
  useQuery({
    queryKey: ['workspace', 'calendar', month],
    queryFn: ({ signal }) => api.get<WorkspaceCalendar>('/workspace/calendar', { month }, { signal }),
  });

const PAGE = 50;

/** Atividades de uma visão do Início ou de uma lista de tarefas (`params.list`), na ordem do servidor. */
export function useActivities(params: Record<string, string>, today: string) {
  const filters = activityFilters(params, today);
  return useCursorList<Activity>({
    queryKey: ['activities', 'workspace', filters],
    fetchPage: (cursor, signal) =>
      api.get<CursorPage<Activity>>('/activities', { ...filters, limit: PAGE, cursor }, { signal }),
    keepPrevious: false,
  });
}

/** O escritório já teve alguma atividade? Separa o primeiro uso de um dia sem atividades. */
export const useAnyActivity = (enabled: boolean) =>
  useQuery({
    queryKey: ['activities', 'workspace', 'any'],
    queryFn: async ({ signal }) => {
      const page = await api.get<CursorPage<Activity>>('/activities', { limit: 1 }, { signal });
      return (page.total ?? page.items.length) > 0;
    },
    enabled,
  });

const ENVELOPES_PER_PAGE = 100;
const ENVELOPE_PAGES = 10;

/**
 * Envelopes concluídos hoje e na semana. A API não tem esses contadores: os concluídos alterados nos últimos 7 dias
 * cobrem a semana inteira, porque a última alteração nunca é anterior à conclusão.
 */
export const useCompletedEnvelopes = (enabled: boolean, today: string) =>
  useQuery({
    queryKey: ['odsign', 'envelopes', 'completed-summary', today],
    queryFn: async ({ signal }) => {
      const envelopes: { completedAt: string | null }[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < ENVELOPE_PAGES; page++) {
        const result = await signatures.get<CursorPage<{ completedAt: string | null }>>(
          '/envelopes',
          { folder: 'completed', period: '7d', limit: ENVELOPES_PER_PAGE, cursor },
          { signal },
        );
        envelopes.push(...result.items);
        if (!result.nextCursor) break;
        cursor = result.nextCursor;
      }
      return countCompleted(envelopes, today);
    },
    enabled,
    placeholderData: keepPreviousData,
  });

/** O que o Início mostra, inclusive nos blocos de outras áreas. */
const KEYS = [
  ['workspace'],
  ['activities', 'workspace'],
  ['task-lists'],
  ['saved-views', 'TASKS'],
  ['notices'],
  ['alerts', 'counts'],
];
/** Dependem de serviços de fora e podem demorar: são pedidos juntos, mas puxar para atualizar não espera por eles. */
const SLOW_KEYS = [['financial'], ['odsign', 'counts'], ['odsign', 'envelopes', 'completed-summary']];

const STALE_AFTER = 60_000;

/** Atualiza o Início ao puxar e, com dados de mais de um minuto, ao voltar para a aba. */
export function useHomeRefresh() {
  const client = useQueryClient();
  const refresh = useCallback(
    (olderThan = 0) => {
      const refetch = (keys: string[][]) =>
        Promise.all(
          keys.map((queryKey) =>
            client.refetchQueries({
              queryKey,
              type: 'active',
              predicate: ({ state }) =>
                !olderThan || (!!state.dataUpdatedAt && Date.now() - state.dataUpdatedAt > olderThan),
            }),
          ),
        );
      void refetch(SLOW_KEYS);
      return refetch(KEYS);
    },
    [client],
  );
  useFocusEffect(
    useCallback(() => {
      void refresh(STALE_AFTER);
    }, [refresh]),
  );
  return useCallback(() => refresh(), [refresh]);
}
