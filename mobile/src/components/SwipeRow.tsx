import { useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import ReanimatedSwipeable, {
  SwipeDirection,
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { DRAWER_EDGE } from '@/lib/device';
import { haptics } from '@/lib/haptics';
import { colors, space, type Color } from '@/theme';
import { gloss } from './Glass';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

export interface SwipeAction {
  label: string;
  icon: IconName;
  /** Preenchimento da pílula; o ícone fica em branco, e o nome, embaixo. */
  color: Color;
  onPress: () => void;
}

/** Só uma linha fica com as ações à mostra: abrir outra fecha a anterior, como no Mail. */
let opened: SwipeableMethods | null = null;

/**
 * Linha com ações ao arrastar: `leading` aparece ao puxar para a direita e `trailing`, para a esquerda. Com `direct`, soltar
 * o dedo já faz a única ação daquele lado. O VoiceOver não arrasta linhas e não lê estes botões: as mesmas ações precisam
 * estar no toque longo e em `accessibilityActions` da linha.
 */
export function SwipeRow({
  leading = [],
  trailing = [],
  direct,
  enabled = true,
  children,
}: {
  leading?: SwipeAction[];
  trailing?: SwipeAction[];
  /** De que lado soltar já é a ação: só no `leading` ou nos dois. */
  direct?: 'leading' | 'both';
  enabled?: boolean;
  children: ReactNode;
}) {
  const row = useRef<SwipeableMethods>(null);
  return (
    <ReanimatedSwipeable
      ref={row}
      friction={1.5}
      overshootFriction={8}
      // A borda da tela fica para o gesto de voltar e para o menu lateral.
      hitSlop={{ left: -DRAWER_EDGE }}
      enabled={enabled && leading.length + trailing.length > 0}
      renderLeftActions={panelOf(leading)}
      renderRightActions={panelOf(trailing)}
      onSwipeableWillOpen={(direction) => {
        haptics.selection();
        if (opened !== row.current) opened?.close();
        opened = row.current;
        const toTheRight = direction === SwipeDirection.RIGHT;
        if (toTheRight ? !direct : direct !== 'both') return;
        row.current?.close();
        (toTheRight ? leading : trailing)[0]?.onPress();
      }}
      onSwipeableWillClose={() => {
        if (opened === row.current) opened = null;
      }}
    >
      {children}
    </ReanimatedSwipeable>
  );
}

const panelOf = (actions: SwipeAction[]) =>
  actions.length
    ? (progress: SharedValue<number>, _translation: SharedValue<number>, { close }: SwipeableMethods) => (
        <Panel actions={actions} progress={progress} close={close} />
      )
    : undefined;

function Panel({
  actions,
  progress,
  close,
}: {
  actions: SwipeAction[];
  progress: SharedValue<number>;
  close: () => void;
}) {
  // Com a linha fechada, um fio da cor das pílulas apareceria na divisória.
  const visible = useAnimatedStyle(() => ({ opacity: progress.get() > 0 ? 1 : 0 }));
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.panel, visible]}
    >
      {actions.map(({ label, icon, color, onPress }) => (
        <Pressable
          key={label}
          onPress={() => {
            close();
            onPress();
          }}
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}
        >
          <View style={[styles.pill, gloss(color)]}>
            <Icon name={icon} color={colors.inverse} />
          </View>
          <Text variant="tiny" align="center" numberOfLines={2} maxFontSizeMultiplier={1.1}>
            {label}
          </Text>
        </Pressable>
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  panel: { flexDirection: 'row', paddingHorizontal: space.xs },
  action: { width: 76, alignItems: 'center', justifyContent: 'center', gap: space.xs },
  pill: { alignItems: 'center', justifyContent: 'center', width: 60, height: 36, borderRadius: 18 },
  pressed: { opacity: 0.6 },
});
