import { use } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSpace } from '@/components/BottomSpace';
import { space } from '@/theme';

/** Margem de baixo da caixa de mensagem: protege da barra do iPhone ou, na aba do Assistente, da barra de abas. */
export function useDockSpace(): number {
  const { bottom } = useSafeAreaInsets();
  const bar = use(BottomSpace);
  return bar === null ? Math.max(bottom, space.sm) : bar + space.sm;
}

/**
 * Quanto a caixa de mensagem sobe a menos que o teclado: a margem de baixo dela fica atrás dele, e sobra só um respiro. As
 * mensagens usam a mesma medida, para subirem junto com a caixa.
 */
export const useKeyboardGap = () => useDockSpace() - space.sm;
