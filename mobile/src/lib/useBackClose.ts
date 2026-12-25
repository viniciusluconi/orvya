import { useIsFocused } from 'expo-router';
import { useEffect, useEffectEvent } from 'react';
import { BackHandler } from 'react-native';

/**
 * O voltar do Android fecha primeiro o que está aberto na tela (menu lateral, seleção de vários itens). No iPhone, que não tem
 * esse botão, nada acontece.
 */
export function useBackClose(open: boolean, close: () => void) {
  const focused = useIsFocused();
  const act = useEffectEvent(close);
  const listening = open && focused;
  useEffect(() => {
    if (!listening) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      act();
      return true;
    });
    return () => subscription.remove();
  }, [listening]);
}
