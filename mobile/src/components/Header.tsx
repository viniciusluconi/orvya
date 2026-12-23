import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { colors, fonts, space, typography } from '@/theme';
import { IconButton, type IconButtonProps } from './Button';
import { Text } from './Text';

/**
 * Barra de navegação das telas em pilha e das folhas: branca, sem linha, com a Inter. Do iOS 26 em diante, o sistema põe os
 * botões dela em cápsulas de vidro.
 */
export const stackHeaderOptions = {
  headerStyle: { backgroundColor: colors.background },
  headerTintColor: colors.primary,
  headerTitleStyle: { fontFamily: fonts.semibold, fontSize: typography.bar.fontSize, color: colors.text },
  headerBackTitleStyle: { fontFamily: fonts.regular },
  headerBackButtonDisplayMode: 'minimal',
  headerShadowVisible: false,
  contentStyle: { backgroundColor: colors.background },
} as const;

/** Formulário longo: folha nativa do iPhone, que desce com o dedo. */
export const modalOptions = { presentation: 'modal' } as const;

/** Botão de texto da barra ("Cancelar", "Editar", "Salvar"). */
export function HeaderButton({
  title,
  accessibilityLabel = title,
  onPress,
  strong,
  disabled,
  loading,
}: {
  title: string;
  /** O que o VoiceOver diz, quando o título sozinho não basta. */
  accessibilityLabel?: string;
  onPress: () => void;
  strong?: boolean;
  disabled?: boolean;
  loading?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading }}
      disabled={disabled || loading}
      hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
      onPress={onPress}
      style={({ pressed }) => [styles.button, (pressed || disabled) && styles.faded]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={colors.primary} />
      ) : (
        <Text
          variant="input"
          tone="primary"
          maxFontSizeMultiplier={1.2}
          style={strong && { fontFamily: fonts.semibold }}
        >
          {title}
        </Text>
      )}
    </Pressable>
  );
}

/** Ícones de ação à direita da barra. */
export function HeaderIcons({ items }: { items: (IconButtonProps & { hidden?: boolean })[] }) {
  return (
    <View style={styles.icons}>
      {items
        .filter((item) => !item.hidden)
        .map(({ hidden: _hidden, ...item }) => (
          <IconButton key={item.label} color={colors.text} size={36} {...item} />
        ))}
    </View>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 32, justifyContent: 'center', paddingHorizontal: space.xs },
  faded: { opacity: 0.5 },
  icons: { flexDirection: 'row', alignItems: 'center', gap: 2 },
});
