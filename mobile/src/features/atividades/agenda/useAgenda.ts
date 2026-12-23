import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useToday } from '@/components/Calendar';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { storage } from '@/lib/storage';
import type { Activity } from '../types';
import {
  byDay,
  queryOf,
  rangeOf,
  requestOf,
  savedAgenda,
  type AgendaParams,
  type AgendaState,
} from './rules';

const NONE: Activity[] = [];

interface CalendarPage {
  items: Activity[];
  total: number;
  /** O servidor traz no máximo 3.000 por consulta. */
  truncated: boolean;
}

/**
 * Situação da agenda. A visão e os filtros ficam guardados no aparelho, por pessoa e escritório; a data começa sempre em
 * hoje. Os atalhos de outras telas chegam pelo endereço (`/agenda?situacao=atrasadas`).
 */
export function useAgenda() {
  const me = useMe();
  const today = useToday();
  const navigation = useNavigation();
  const params = useLocalSearchParams() as AgendaParams;
  const key = `agenda:${me.user.id}:${me.tenant?.id ?? ''}`;
  const [state, setState] = useState<AgendaState>(() => ({
    ...savedAgenda(storage.get(key)),
    day: today,
    range: null,
    overdue: false,
  }));

  const requested = requestOf(params);
  const request = requested && JSON.stringify(requested);
  const [answered, setAnswered] = useState<string | null>(null);
  if (request !== answered) {
    setAnswered(request);
    if (requested) setState({ ...state, day: today, range: null, overdue: false, ...requested });
  }
  useEffect(() => {
    // O pedido vale uma vez: com o endereço limpo, o mesmo atalho tocado de novo volta a valer.
    if (request)
      navigation.setParams({
        situacao: undefined,
        visao: undefined,
        de: undefined,
        ate: undefined,
        dia: undefined,
      } as never);
  }, [request, navigation]);

  // Na virada do dia, quem estava em hoje continua em hoje.
  const [lastToday, setLastToday] = useState(today);
  if (today !== lastToday) {
    setLastToday(today);
    if (state.day === lastToday && !state.range) setState({ ...state, day: today });
  }

  /** Anda pela agenda. A função recebe a situação mais recente: um toque pode escolher o dia e trocar o mês. */
  const go = (patch: Partial<AgendaState> | ((current: AgendaState) => Partial<AgendaState>)) =>
    setState((current) => ({ ...current, ...(typeof patch === 'function' ? patch(current) : patch) }));
  /** Escolhe a visão ou os filtros, que valem também na próxima vez. */
  const choose = (patch: Partial<AgendaState>) => {
    const { view, filters } = { ...state, ...patch };
    storage.set(key, { view, filters });
    go(patch);
  };

  const filter = queryOf(state);
  const query = useQuery({
    queryKey: ['activities', 'calendar', filter],
    queryFn: ({ signal }) => api.get<CalendarPage>('/activities', filter, { signal }),
  });
  // O escritório que nunca teve atividades vê a apresentação da agenda no lugar da grade vazia.
  const any = useQuery({
    queryKey: ['activities', 'any'],
    queryFn: ({ signal }) => api.get<{ total: number }>('/activities', { limit: 1 }, { signal }),
    enabled: query.data?.total === 0,
    staleTime: 60_000,
  });

  const client = useQueryClient();
  useFocusEffect(
    useCallback(() => {
      void client.refetchQueries({ queryKey: ['activities', 'calendar'], type: 'active', stale: true });
    }, [client]),
  );

  const range = rangeOf(state);
  const items = query.data?.items ?? NONE;
  const from = range?.from;
  const to = range?.to;
  const days = useMemo(() => byDay(items, from && to ? { from, to } : null), [items, from, to]);
  // Depois da primeira atividade a conferência fica desligada, com a resposta antiga: valem as duas juntas.
  const unused = query.data?.total === 0 && any.data?.total === 0;
  return { state, go, choose, today, range, query, items, days, unused };
}

export type Agenda = ReturnType<typeof useAgenda>;
