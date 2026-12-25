import type { ReactNode } from 'react';
import { FullWindowOverlay } from 'react-native-screens';

/** O sistema já esconde a tela na lista de apps, sem precisar da capa (CoverLayer.android.tsx). */
export const HIDDEN_BY_SYSTEM = false as boolean;

/** Camada do bloqueio: acima de tudo, inclusive das folhas abertas. */
export const CoverLayer = ({ children }: { children: ReactNode }) => (
  <FullWindowOverlay>{children}</FullWindowOverlay>
);
