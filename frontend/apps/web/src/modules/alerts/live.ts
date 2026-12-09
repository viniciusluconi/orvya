import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useMe } from '@/lib/auth';

const connections = new Map<
  string,
  { source: EventSource; listeners: Set<(type: string, data: unknown) => void> }
>();

/** Conexão SSE única (`/api/v1/events/stream`) compartilhada pela aplicação; invalida alertas em tempo real. */
export function useLiveEvents(onEvent?: (type: string, data: any) => void) {
  const qc = useQueryClient();
  const me = useMe();
  const scope = `${me.user.id}:${me.tenant?.id ?? ''}:${me.impersonation?.endsAt ?? ''}`;
  const callback = useRef(onEvent);
  callback.current = onEvent;
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const handler = (type: string, data: unknown) => {
      if (type.startsWith('alert.') || type === 'ready') {
        qc.invalidateQueries({ queryKey: ['alerts'] });
        // O contador do item ODSign do menu são avisos de envelopes não lidos: muda com cada aviso criado ou lido.
        qc.invalidateQueries({ queryKey: ['odsign', 'counts'] });
      }
      if (
        type === 'alert.created' &&
        data &&
        typeof data === 'object' &&
        'link' in data &&
        typeof data.link === 'string' &&
        data.link.startsWith('/app/odsign/')
      ) {
        qc.invalidateQueries({ queryKey: ['odsign'] });
      }
      if (
        type === 'alert.created' &&
        data &&
        typeof data === 'object' &&
        'matterId' in data &&
        typeof data.matterId === 'string'
      ) {
        qc.invalidateQueries({ queryKey: ['matters'] });
        qc.invalidateQueries({ queryKey: ['movements'] });
      }
      callback.current?.(type, data);
    };
    let connection = connections.get(scope);
    if (!connection) {
      connection = {
        source: new EventSource('/api/v1/events/stream', { withCredentials: true }),
        listeners: new Set(),
      };
      connections.set(scope, connection);
      const listeners = connection.listeners;
      const dispatch = (type: string) => (ev: MessageEvent) => {
        let data: unknown = null;
        try {
          data = JSON.parse(ev.data)?.payload ?? null;
        } catch {
          /* evento sem JSON */
        }
        listeners.forEach((l) => l(type, data));
      };
      for (const t of ['ready', 'alert.created', 'alert.read', 'alert.updated'])
        connection.source.addEventListener(t, dispatch(t) as EventListener);
    }
    connection.listeners.add(handler);
    return () => {
      connection.listeners.delete(handler);
      if (connection.listeners.size === 0) {
        connection.source.close();
        connections.delete(scope);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, qc]);
}
