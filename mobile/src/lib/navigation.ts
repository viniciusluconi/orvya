import { router, useNavigation } from 'expo-router';
import { useEffect, useEffectEvent } from 'react';

/** Volta uma tela; sem tela anterior (abertura por aviso), vai para a Agenda, a tela inicial. */
export function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/agenda');
}

const watching = new Set<(tab: string) => void>();

/** Aba escolhida no menu lateral: a tela dela fica sabendo, como no toque na barra de baixo. */
export const chooseTab = (tab: string) => watching.forEach((listener) => listener(tab));

/** Toque na aba, na barra de baixo ou no menu lateral, também com ela já aberta. */
export function useTabPress(tab: string, act: () => void) {
  const navigation = useNavigation();
  const press = useEffectEvent(act);
  useEffect(() => {
    const listener = (chosen: string) => {
      if (chosen === tab) press();
    };
    watching.add(listener);
    const stop = navigation.addListener('tabPress' as never, () => press());
    return () => {
      watching.delete(listener);
      stop();
    };
  }, [navigation, tab]);
}
