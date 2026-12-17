import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** Fichas com histórico de cada campo. */
export type HistoryEntity = 'CONTACT' | 'MATTER' | 'CONSULTATION' | 'ENTRY';
/** Por onde veio a alteração. */
export type HistorySource = 'PERSON' | 'CAPTAIN' | 'MONITOR' | 'IMPORT' | 'SYSTEM';

export interface HistoryItem {
  auditId: string;
  at: string;
  kind: 'CREATE' | 'CHANGE';
  field: string | null;
  label: string;
  before: unknown;
  after: unknown;
  beforeText: string | null;
  afterText: string | null;
  actorId: string | null;
  actorName: string | null;
  source: HistorySource;
  restored: boolean;
  restorable: boolean;
}

export const SOURCE_LABEL: Record<HistorySource, string> = {
  PERSON: 'Pessoa',
  CAPTAIN: 'Assistente',
  MONITOR: 'Monitoramento',
  IMPORT: 'Importação',
  SYSTEM: 'Sistema',
};

export const historyKey = (entity: HistoryEntity, id: string) => ['history', entity, id] as const;

export function useFieldHistory(entity: HistoryEntity, id: string, enabled = true) {
  return useQuery({
    queryKey: historyKey(entity, id),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<HistoryItem[]>(`/history/${entity}/${encodeURIComponent(id)}`, undefined, { signal }),
    enabled,
  });
}
