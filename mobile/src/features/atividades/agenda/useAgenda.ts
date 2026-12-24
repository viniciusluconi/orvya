import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useEffect, useEffectEvent, useMemo, useState } from 'react';
import { useToday } from '@/components/Calendar';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { storage } from '@/lib/storage';
import type { Activity } from '../types';
import {
  byDay,
  CLEARED,
  queryOf,
  rangeOf,
  requestOf,
  savedFilters,
  type AgendaFilters,
  type AgendaParams,
  type AgendaState,
  type AgendaView,
} from './rules';

const NONE: Activity[] = [];

interface CalendarPage {
  items: Activity[];
  total: number;
  /** O servidor traz no máximo 3.000 por consulta. */
  truncated: boolean;
}

/** Atividades do que está à vista. */
export const calendarQuery = (state: AgendaState) => {
  const filter = queryOf(state);
  return {
    queryKey: ['activities', 'calendar', filter],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<CalendarPage>('/activities', filter, { signal }),
  };
};

/** A Agenda é a tela inicial do app, e abre sempre em lista. */
const HOME_VIEW: AgendaView = 'lista';

/**
 * Situação da agenda. Os filtros ficam guardados no aparelho, por pessoa e escritório; a visão escolhida vale até o app
 * fechar, e a data começa sempre em hoje. Os atalhos de outras telas chegam pelo endereço (`/agenda?situacao=atrasadas`) e
 * valem sem os filtros da pessoa, que voltam quando ela sai dele.
 */
export function useAgenda() {
  const me = useMe();
  const today = useToday();
  const navigation = useNavigation();
  const params = useLocalSearchParams() as AgendaParams;
  const key = `agenda:${me.user.id}:${me.tenant?.id ?? ''}`;
  /** Visão que a pessoa escolheu desde que abriu o app. */
  const [chosen, setChosen] = useState(HOME_VIEW);
  const [state, setState] = useState<AgendaState>(() => ({
    view: HOME_VIEW,
    filters: savedFilters(storage.get(key)),
    day: today,
    range: null,
    overdue: false,
    visiting: false,
  }));

  const requested = requestOf(params);
  const request = requested && JSON.stringify(requested);
  const [answered, setAnswered] = useState<string | null>(null);
  const [lastToday, setLastToday] = useState(today);
  if (request !== answered) {
    setAnswered(request);
    if (requested)
      setState({
        ...state,
        filters: CLEARED,
        day: today,
        range: null,
        overdue: false,
        ...requested,
        visiting: true,
      });
  } else if (today !== lastToday) {
    // Na virada do dia, quem estava em hoje continua em hoje.
    setLastToday(today);
    if (state.day === lastToday && !state.range) setState({ ...state, day: today });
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

  /** Anda pela agenda. A função recebe a situação mais recente: um toque pode escolher o dia e trocar o mês. */
  const go = (patch: Partial<AgendaState> | ((current: AgendaState) => Partial<AgendaState>)) =>
    setState((current) => ({ ...current, ...(typeof patch === 'function' ? patch(current) : patch) }));
  /** Sai do atalho e do período próprio, de volta aos filtros da pessoa. */
  const leave = (patch: Partial<AgendaState> = {}) =>
    go({
      filters: savedFilters(storage.get(key)),
      range: null,
      overdue: false,
      visiting: false,
      ...patch,
    });
  const chooseView = (view: AgendaView) => {
    setChosen(view);
    leave({ view });
  };
  /** Aplica os filtros, que valem também na próxima vez, a não ser dentro de um atalho. */
  const applyFilters = (filters: AgendaFilters, patch: Partial<AgendaState> = {}) => {
    if (!state.visiting) storage.set(key, { filters });
    go({ ...patch, filters });
  };
  // Tocar na aba encerra o atalho: sem isto, ela continuaria só nas atrasadas até a pessoa escolher outra visão.
  const onTabPress = useEffectEvent(() => {
    if (state.visiting) leave({ view: chosen, day: today });
  });
  useEffect(() => navigation.addListener('tabPress' as never, () => onTabPress()), [navigation]);

  const query = useQuery(calendarQuery(state));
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
  return { state, go, leave, chooseView, applyFilters, today, range, query, items, days, unused };
}

export type Agenda = ReturnType<typeof useAgenda>;
