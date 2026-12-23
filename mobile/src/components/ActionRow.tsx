import { useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { IconButton } from '@/components/Button';
import { Icon, type IconName } from '@/components/Icon';
import { Row, type RowProps } from '@/components/Row';
import { Text } from '@/components/Text';
import { haptics } from '@/lib/haptics';
import { colors, size, space } from '@/theme';

/** Ação que aparece ao arrastar a linha para a esquerda; está também no menu. */
export interface QuickAction {
  label: string;
  icon: IconName;
  tone?: 'neutral' | 'primary' | 'danger';
  onPress: () => void;
}

const TONES = { neutral: colors.muted, primary: colors.primary, danger: colors.danger };

/** Só uma linha fica com as ações à mostra: abrir outra fecha a anterior, como no Mail. */
let openRow: SwipeableMethods | null = null;

/**
 * Linha de documento ou de envelope com as ações por perto: o "…" e o toque longo abrem o menu, e arrastar para a esquerda
 * mostra as mais usadas. O "…" fica por cima da linha, e não dentro dela, para o VoiceOver alcançar os dois.
 */
export function ActionRow({
  name,
  busy,
  onMenu,
  quick = [],
  children,
  ...row
}: Pick<RowProps, 'onPress' | 'leading' | 'children' | 'accessibilityLabel' | 'accessibilityHint'> & {
  /** Nome do item, para o rótulo do "…". */
  name: string;
  /** Com uma operação em andamento: o "…" gira, e nenhuma outra começa. */
  busy?: boolean;
  onMenu: () => void;
  quick?: QuickAction[];
}) {
  const swipe = useRef<SwipeableMethods>(null);
  return (
    <ReanimatedSwipeable
      ref={swipe}
      friction={1.5}
      overshootFriction={8}
      // A borda da tela fica para o gesto de voltar do iPhone.
      hitSlop={{ left: -24 }}
      enabled={quick.length > 0 && !busy}
      renderRightActions={(progress, _translation, { close }) => (
        <QuickActions actions={quick} progress={progress} close={close} />
      )}
      onSwipeableWillOpen={() => {
        haptics.selection();
        if (openRow !== swipe.current) openRow?.close();
        openRow = swipe.current;
      }}
      onSwipeableWillClose={() => {
        if (openRow === swipe.current) openRow = null;
      }}
    >
      <View>
        <Row
          {...row}
          onLongPress={busy ? undefined : onMenu}
          accessibilityActions={[
            ...quick.map(({ label }) => ({ name: label, label })),
            { name: 'menu', label: 'Mais ações' },
          ]}
          onAccessibilityAction={(action) => {
            if (busy) return;
            if (action === 'menu') onMenu();
            else quick.find(({ label }) => label === action)?.onPress();
          }}
          style={styles.row}
        >
          {children}
        </Row>
        <IconButton
          icon="ellipsis-h"
          label={`Mais ações de ${name}`}
          color={colors.muted}
          loading={busy}
          onPress={onMenu}
          style={styles.more}
        />
      </View>
    </ReanimatedSwipeable>
  );
}

/**
 * Botões atrás da linha. Com ela fechada ficam transparentes, para a cor não vazar na divisória; e nunca entram na leitura
 * em voz alta, porque o VoiceOver oferece as mesmas ações na própria linha.
 */
function QuickActions({
  actions,
  progress,
  close,
}: {
  actions: QuickAction[];
  progress: SharedValue<number>;
  close: () => void;
}) {
  const visible = useAnimatedStyle(() => ({ opacity: progress.get() > 0 ? 1 : 0 }));
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.actions, visible]}
    >
      {actions.map((action) => (
        <Pressable
          key={action.label}
          onPress={() => {
            close();
            action.onPress();
          }}
          style={({ pressed }) => [
            styles.action,
            { backgroundColor: TONES[action.tone ?? 'neutral'] },
            pressed && styles.pressed,
          ]}
        >
          <Icon name={action.icon} size={20} color={colors.inverse} />
          <Text variant="small" tone="inverse" align="center" numberOfLines={2} maxFontSizeMultiplier={1.1}>
            {action.label}
          </Text>
        </Pressable>
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: { paddingRight: size.touch + space.sm },
  more: { position: 'absolute', top: space.xs, right: space.xs },
  actions: { flexDirection: 'row' },
  action: {
    width: 88,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
    paddingHorizontal: space.xs,
  },
  pressed: { opacity: 0.8 },
});
