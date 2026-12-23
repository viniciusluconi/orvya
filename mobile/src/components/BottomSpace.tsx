import { createContext, use } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** Espaço que a barra flutuante ocupa no fim da tela; `null` onde não há barra. */
export const BottomSpace = createContext<number | null>(null);

/** Quanto o fim do conteúdo precisa subir para não ficar atrás da barra de abas ou da área segura. */
export function useBottomSpace(): number {
  const { bottom } = useSafeAreaInsets();
  return use(BottomSpace) ?? bottom;
}
