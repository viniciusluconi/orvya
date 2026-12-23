import { onlineManager, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import type { Area } from '@/lib/refresh';
import { identityOf } from '@/lib/session';
import { eventChannel } from './eventStream';

/** Conteúdo de `alert.created`. Conforme quem publica, faltam campos: nada além do nome do evento é garantido. */
interface LivePayload {
  category?: string;
  link?: string | null;
  matterId?: string;
}

/** O que mais muda quando chega uma notificação de cada assunto. */
const BY_CATEGORY: Record<string, Area[] | undefined> = {
  PUBLICATION: ['publications'],
  MOVEMENT: ['matters'],
  LAWSUIT: ['matters'],
  TASK: ['activities', 'workspace', 'task-lists'],
  CALENDAR: ['activities', 'workspace'],
  FINANCIAL: ['financial', 'billing'],
  CUSTOMER_PORTAL: ['contacts', 'documents'],
  DOCUMENT: ['odsign', 'documents'],
  OTHER: ['comments', 'consultations'],
};

/** Áreas a buscar de novo depois de um evento. O canal só avisa que algo mudou; os dados vêm sempre da API. */
export function areasOf(event: string, payload: LivePayload | null): Area[] {
  if (event !== 'ready' && !event.startsWith('alert.')) return [];
  if (event !== 'alert.created') return ['alerts'];
  return [
    ...new Set<Area>([
      'alerts',
      ...(BY_CATEGORY[payload?.category ?? ''] ?? []),
      ...(payload?.matterId ? (['matters'] as const) : []),
      ...(payload?.link?.startsWith('/app/odsign/') ? (['odsign'] as const) : []),
    ]),
  ];
}

export function payloadOf(data: string): LivePayload | null {
  try {
    const parsed: unknown = JSON.parse(data);
    const payload = parsed && typeof parsed === 'object' ? (parsed as { payload?: unknown }).payload : null;
    return payload && typeof payload === 'object' ? (payload as LivePayload) : null;
  } catch {
    return null;
  }
}

/** Um lote (dezenas de faturas vencidas) manda um evento por aviso: as telas buscam uma vez só. */
const GROUP = 1_000;

/** Junta as áreas dos eventos próximos e atualiza todas de uma vez. */
function groupedRefresh(client: QueryClient) {
  const waiting = new Set<Area>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    timer = undefined;
    const areas = new Set(waiting);
    waiting.clear();
    void client.invalidateQueries({ predicate: (query) => areas.has(query.queryKey[0] as Area) });
  };
  return {
    add(areas: Area[]) {
      areas.forEach((area) => waiting.add(area));
      if (waiting.size) timer ??= setTimeout(flush, GROUP);
    },
    cancel: () => clearTimeout(timer),
  };
}

/**
 * Notificações em tempo real enquanto o app está à frente: em segundo plano, quem avisa é o iPhone. Uma conexão por
 * pessoa e escritório; a cada reconexão as notificações são buscadas de novo, porque o canal não repete o que se perdeu.
 */
export function useLiveUpdates() {
  const client = useQueryClient();
  const identity = identityOf(useMe());
  useEffect(() => {
    const refresh = groupedRefresh(client);
    const channel = eventChannel({
      open: (signal) =>
        api.response('GET', '/events/stream', undefined, {
          signal,
          headers: { Accept: 'text/event-stream' },
        }),
      onEvent: (event, data) => refresh.add(areasOf(event, payloadOf(data))),
    });
    // `inactive` é passageiro (Central de Controle, lista de apps): só o segundo plano fecha a conexão.
    const follow = (state: string) => {
      if (state === 'active') channel.start();
      else if (state === 'background') channel.stop();
    };
    follow(AppState.currentState ?? 'active');
    const appState = AppState.addEventListener('change', follow);
    const online = onlineManager.subscribe((connected) => {
      if (connected && AppState.currentState !== 'background') channel.start();
    });
    return () => {
      appState.remove();
      online();
      channel.stop();
      refresh.cancel();
    };
    // Mudou a pessoa ou o escritório, muda o canal.
  }, [client, identity]);
}
