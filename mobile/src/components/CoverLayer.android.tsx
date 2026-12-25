import type { ReactNode } from 'react';
import { BackHandler, Modal } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

/** Quem esconde a tela na lista de apps recentes é o sistema: veja src/lib/recents.android.ts. */
export const HIDDEN_BY_SYSTEM = true as boolean;

/**
 * Camada do bloqueio: outra janela, aberta depois das folhas e por isso acima delas. O voltar do sistema sai do app, e nunca
 * do bloqueio.
 */
export const CoverLayer = ({ children }: { children: ReactNode }) => (
  <Modal
    visible
    animationType="none"
    statusBarTranslucent
    navigationBarTranslucent
    onRequestClose={() => BackHandler.exitApp()}
  >
    <SafeAreaProvider>{children}</SafeAreaProvider>
  </Modal>
);
