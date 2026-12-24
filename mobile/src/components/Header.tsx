import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { colors, space, typography } from '@/theme';
import { IconButton, type IconButtonProps } from './Button';
import { SystemGlass } from './Glass';
import { Text } from './Text';

/**
 * Barra de navegação das telas em pilha e das folhas: branca, sem linha, com a seta de voltar no traço dos outros ícones. Do
 * iOS 26 em diante, o sistema põe os botões dela em cápsulas de vidro. Nas telas em blocos, `Page` a deixa cinza.
 */
export const stackHeaderOptions = {
  headerStyle: { backgroundColor: colors.background },
  headerTintColor: colors.action,
  headerTitleStyle: {
    fontWeight: typography.heading.fontWeight,
    fontSize: typography.heading.fontSize,
    color: colors.text,
  },
  headerBackIcon: { type: 'image', source: require('../../assets/imagens/voltar.png') },
  headerBackButtonDisplayMode: 'minimal',
  headerShadowVisible: false,
  contentStyle: { backgroundColor: colors.background },
} as const;

/** Formulário longo: folha nativa do iPhone, que desce com o dedo. */
export const modalOptions = { presentation: 'modal' } as const;

/** Botão de texto da barra ("Cancelar", "Editar", "Salvar"), em preto como os de ícone. */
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
        <ActivityIndicator size="small" color={colors.action} />
      ) : (
        <Text variant={strong ? 'heading' : 'input'} maxFontSizeMultiplier={1.2} style={styles.title}>
          {title}
        </Text>
      )}
    </Pressable>
  );
}

/** Ícones de ação à direita da barra. Com `menu`, o toque abre o menu do iPhone, que sai do próprio botão. */
export function HeaderIcons({ items }: { items: (IconButtonProps & { hidden?: boolean })[] }) {
  return (
    <SystemGlass>
      <View style={styles.icons}>
        {items
          .filter((item) => !item.hidden)
          .map(({ hidden: _hidden, ...item }) => (
            <IconButton key={item.label} {...item} />
          ))}
      </View>
    </SystemGlass>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 32, justifyContent: 'center', paddingHorizontal: space.xs },
  title: { color: colors.action },
  faded: { opacity: 0.5 },
  icons: { flexDirection: 'row', alignItems: 'center' },
});
