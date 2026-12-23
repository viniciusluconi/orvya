import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { destinationOf } from './access';
import { AlertSheet } from './AlertSheet';
import type { AlertRow } from './types';

/** Notificação pedida pelo endereço (`?aviso=<id>`): um aviso do iPhone tocado que não tem tela própria no app. */
export function LinkedAlert({ id }: { id: string | undefined }) {
  const perms = usePerms();
  // O texto continua na folha enquanto ela fecha.
  const [last, setLast] = useState(id);
  if (id && id !== last) setLast(id);
  const { data, error, refetch } = useQuery({
    queryKey: ['alerts', 'detail', last],
    queryFn: ({ signal }) => api.get<AlertRow>(`/alerts/${last}`, undefined, { signal }),
    enabled: !!last,
  });
  return (
    <AlertSheet
      open={!!id}
      onClose={() => router.setParams({ aviso: undefined })}
      alert={data ?? null}
      reason={data ? destinationOf(data.link, perms).reason : null}
      error={error}
      onRetry={() => void refetch()}
    />
  );
}
