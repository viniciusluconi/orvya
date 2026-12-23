import { useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { Icon, type IconName } from '@/components/Icon';
import { Text } from '@/components/Text';
import { haptics } from '@/lib/haptics';
import { colors, space } from '@/theme';

export interface SwipeAction {
  label: string;
  icon: IconName;
  color: string;
  onPress: () => void;
}

/** Só uma linha fica aberta por vez, como nas listas do iPhone. */
let opened: SwipeableMethods | null = null;

/**
 * Ações ao arrastar uma linha para o lado: `leading` à esquerda e `trailing` à direita. Quem usa o VoiceOver tem as mesmas
 * ações em `accessibilityActions` da própria linha; por isso os botões daqui ficam fora da leitura.
 */
export function SwipeRow({
  leading = [],
  trailing = [],
  children,
}: {
  leading?: SwipeAction[];
  trailing?: SwipeAction[];
  children: ReactNode;
}) {
  const row = useRef<SwipeableMethods>(null);
  if (!leading.length && !trailing.length) return children;
  const buttons = (actions: SwipeAction[], progress: SharedValue<number>) =>
    actions.length > 0 && (
      <Actions actions={actions} progress={progress} onDone={() => row.current?.close()} />
    );
  return (
    <ReanimatedSwipeable
      ref={row}
      friction={1.5}
      overshootFriction={8}
      renderLeftActions={(progress) => buttons(leading, progress)}
      renderRightActions={(progress) => buttons(trailing, progress)}
      onSwipeableWillOpen={() => {
        haptics.selection();
        if (opened !== row.current) opened?.close();
        opened = row.current;
      }}
      onSwipeableWillClose={() => {
        if (opened === row.current) opened = null;
      }}
    >
      {children}
    </ReanimatedSwipeable>
  );
}

function Actions({
  actions,
  progress,
  onDone,
}: {
  actions: SwipeAction[];
  progress: SharedValue<number>;
  onDone: () => void;
}) {
  // Com a linha fechada, um fio da cor dos botões apareceria nas bordas dela.
  const visibility = useAnimatedStyle(() => ({ opacity: progress.get() > 0 ? 1 : 0 }));
  return (
    <Animated.View
      style={[styles.actions, visibility]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {actions.map((action) => (
        <Pressable
          key={action.label}
          onPress={() => {
            onDone();
            action.onPress();
          }}
          style={({ pressed }) => [
            styles.action,
            { backgroundColor: action.color },
            pressed && styles.pressed,
          ]}
        >
          <Icon name={action.icon} size={20} color={colors.inverse} />
          <Text variant="small" tone="inverse" numberOfLines={1} maxFontSizeMultiplier={1.1}>
            {action.label}
          </Text>
        </Pressable>
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row' },
  action: {
    width: 86,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
    paddingHorizontal: space.xs,
  },
  pressed: { opacity: 0.8 },
});
