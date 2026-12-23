import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { space } from '@/theme';

/**
 * Quanto a caixa de mensagem sobe a menos que o teclado: a margem de baixo dela, que protege da barra do iPhone, fica
 * atrás dele, e sobra só um respiro. As mensagens usam a mesma medida, para subirem junto com a caixa.
 */
export const useKeyboardGap = () => Math.max(useSafeAreaInsets().bottom, space.sm) - space.sm;
