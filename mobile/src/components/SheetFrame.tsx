import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { goBack } from '@/lib/navigation';
import type { HeaderOptions } from './ScreenHeader';
import { RaisedScreen } from './Surface';

export interface SheetFrameProps {
  /** As opções da tela, para a folha que desenha a própria barra (SheetFrame.android.tsx). */
  options: HeaderOptions & { gestureEnabled?: boolean };
  children: ReactNode;
}

/**
 * Em volta de uma tela aberta em folha. No iPhone, a folha é a do sistema. Ela não tem botão de fechar: quem usa o VoiceOver
 * sai com o gesto dele, os dois dedos em Z.
 */
export const SheetFrame = ({ children }: SheetFrameProps) => (
  <View testID="folha" style={styles.fill} onAccessibilityEscape={goBack}>
    <RaisedScreen>{children}</RaisedScreen>
  </View>
);

const styles = StyleSheet.create({ fill: { flex: 1 } });
