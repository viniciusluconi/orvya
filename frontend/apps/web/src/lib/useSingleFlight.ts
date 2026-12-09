import { useRef } from 'react';

/** Trava síncrona por intenção; a mutation continua responsável por feedback/erro. */
export function useSingleFlight() {
  const running = useRef(false);
  return async <T>(task: () => Promise<T>) => {
    if (running.current) return;
    running.current = true;
    try {
      return await task();
    } finally {
      running.current = false;
    }
  };
}
