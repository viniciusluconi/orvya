import { onlineManager } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useToast } from './Toast';

/** Avisa, em qualquer tela, que o iPhone está sem internet, e some quando ela volta. */
export function ConnectionNotice() {
  const toast = useToast();
  const shown = useRef<number>(undefined);
  useEffect(
    () =>
      onlineManager.subscribe((online) => {
        if (online && shown.current) toast.dismiss(shown.current);
        shown.current = online
          ? undefined
          : toast.warning('Você está sem conexão', {
              id: shown.current,
              description: 'As telas mostram os últimos dados carregados.',
              sticky: true,
            });
      }),
    [toast],
  );
  return null;
}
