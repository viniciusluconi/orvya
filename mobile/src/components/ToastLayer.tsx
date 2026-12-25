import type { ReactNode } from 'react';
import { FullWindowOverlay } from 'react-native-screens';

/**
 * No iPhone, a camada de janela inteira fica acima das folhas nativas. Ela não prende o VoiceOver: o aviso é lido, e a tela
 * de baixo continua ao alcance.
 */
export const ToastLayer = ({ children }: { children: ReactNode }) => (
  <FullWindowOverlay unstable_accessibilityContainerViewIsModal={false}>{children}</FullWindowOverlay>
);

/** Os avisos dentro de uma folha, só onde a camada de cima não a cobre (ToastLayer.android.tsx). */
export const SheetToasts = () => null;
