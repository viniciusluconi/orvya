import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

const MINUTE = 60_000;

function watch(onChange: () => void) {
  const timer = setInterval(onChange, MINUTE / 4);
  const subscription = AppState.addEventListener('change', onChange);
  return () => {
    clearInterval(timer);
    subscription.remove();
  };
}

const now = () => Math.floor(Date.now() / MINUTE) * MINUTE;

/** Hora atual, arredondada ao minuto: mantém "12 min" e os grupos Hoje e Ontem certos com a tela parada. */
export const useMinute = () => useSyncExternalStore(watch, now, now);
