import { useEffect, useRef } from 'react';

/**
 * Valor atual para o que termina depois de um pedido demorado: a função que ficou esperando ainda enxerga o valor da hora
 * do toque, e a pessoa pode ter continuado a preencher.
 */
export function useLatest<T>(value: T) {
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);
  return latest;
}
