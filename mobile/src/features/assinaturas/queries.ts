import { useQuery } from '@tanstack/react-query';
import type { Query } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { useCursorList, type CursorPage } from '@/lib/lists';
import { signatures } from './service';
import type {
  EnvelopeDetail,
  EnvelopeEvent,
  EnvelopeItem,
  SignatureConnection,
  SituationCounts,
} from './types';

/** Situação da conta de assinaturas do escritório. Enquanto ela é preparada, a tela espera e abre sozinha. */
export function useSignatureConnection() {
  return useQuery({
    queryKey: ['odsign', 'connection'],
    queryFn: ({ signal }) => signatures.get<SignatureConnection>('/connection', undefined, { signal }),
    enabled: usePerms().feature('odsign'),
    staleTime: 60_000,
    refetchInterval: ({ state }) => (state.data?.provision?.status === 'PENDING' ? 5_000 : false),
  });
}

/** Envelopes de cada situação e os avisos por abrir (`unseen`), conferidos a cada cinco minutos, como no web. */
export function useSituationCounts() {
  return useQuery({
    queryKey: ['odsign', 'counts'],
    queryFn: ({ signal }) => signatures.get<SituationCounts>('/envelopes/counts', undefined, { signal }),
    enabled: usePerms().feature('odsign'),
    refetchInterval: 5 * 60_000,
  });
}

/** Sem recorte de data, como no web: a API mostraria só os últimos seis meses. */
export const useEnvelopeList = (query: Query, enabled = true) =>
  useCursorList<EnvelopeItem>({
    queryKey: ['odsign', 'envelopes', query],
    fetchPage: (cursor, signal) =>
      signatures.get<CursorPage<EnvelopeItem>>(
        '/envelopes',
        { ...query, period: 'all', limit: 30, cursor },
        { signal },
      ),
    enabled,
  });

export const envelopeKey = (id: string) => ['odsign', 'envelope', id] as const;

export const useEnvelope = (id: string) =>
  useQuery({
    queryKey: envelopeKey(id),
    queryFn: ({ signal }) => signatures.get<EnvelopeDetail>(`/envelopes/${id}`, undefined, { signal }),
    enabled: usePerms().feature('odsign'),
  });

export const useEnvelopeEvents = (id: string) =>
  useQuery({
    queryKey: ['odsign', 'events', id],
    queryFn: ({ signal }) =>
      signatures.get<{ items: EnvelopeEvent[] }>(`/envelopes/${id}/events`, undefined, { signal }),
    // O servidor já tentou três vezes: repetir daqui só alongaria a espera.
    retry: false,
  });
