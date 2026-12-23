import { useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import ReanimatedSwipeable, {
  SwipeDirection,
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { Icon, type IconName } from '@/components/Icon';
import { Text } from '@/components/Text';
import { haptics } from '@/lib/haptics';
import { colors, space } from '@/theme';

export interface SwipeAction {
  icon: IconName;
  label: string;
  color: string;
  onPress: () => void;
}

/** Só uma linha fica com as ações à mostra: abrir outra fecha a anterior, como no Mail. */
let openRow: SwipeableMethods | null = null;

/**
 * Linha com ações por gesto: arrastar para a direita já dispara `lead`; para a esquerda, mostra `actions`. As mesmas ações
 * precisam estar no toque longo e em `accessibilityActions` da linha, para quem não usa o gesto.
 */
export function SwipeRow({
  lead,
  actions,
  children,
}: {
  lead?: SwipeAction;
  actions: SwipeAction[];
  children: ReactNode;
}) {
  const row = useRef<SwipeableMethods>(null);
  return (
    <ReanimatedSwipeable
      ref={row}
      friction={1.5}
      overshootFriction={8}
      // A borda da tela fica para o gesto de voltar do iPhone.
      hitSlop={{ left: -24 }}
      enabled={!!lead || actions.length > 0}
      renderLeftActions={
        lead && ((progress, _translation, { close }) => <Panel {...{ progress, close }} actions={[lead]} />)
      }
      renderRightActions={
        actions.length
          ? (progress, _translation, { close }) => <Panel {...{ progress, close, actions }} />
          : undefined
      }
      onSwipeableWillOpen={(direction) => {
        haptics.selection();
        if (openRow !== row.current) openRow?.close();
        openRow = row.current;
        if (direction !== SwipeDirection.RIGHT) return;
        row.current?.close();
        lead?.onPress();
      }}
      onSwipeableWillClose={() => {
        if (openRow === row.current) openRow = null;
      }}
    >
      {children}
    </ReanimatedSwipeable>
  );
}

/**
 * Ações atrás da linha. Com ela fechada ficam transparentes, para a cor não vazar na divisória, e nunca entram na leitura em
 * voz alta: o VoiceOver oferece as mesmas ações na própria linha.
 */
function Panel({
  progress,
  actions,
  close,
}: {
  progress: SharedValue<number>;
  actions: SwipeAction[];
  close: () => void;
}) {
  const visible = useAnimatedStyle(() => ({ opacity: progress.get() > 0 ? 1 : 0 }));
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.panel, visible]}
    >
      {actions.map(({ icon, label, color, onPress }) => (
        <Pressable
          key={label}
          onPress={() => {
            close();
            onPress();
          }}
          style={[styles.action, { backgroundColor: color }]}
        >
          <Icon name={icon} size={20} color={colors.inverse} />
          <Text variant="tiny" tone="inverse" numberOfLines={1} maxFontSizeMultiplier={1.1}>
            {label}
          </Text>
        </Pressable>
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  panel: { flexDirection: 'row' },
  action: { width: 84, alignItems: 'center', justifyContent: 'center', gap: space.xs },
});
