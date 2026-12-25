import { createContext, use, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { goBack } from '@/lib/navigation';
import { colors, layers, size, space, typography } from '@/theme';
import { IconButton, type IconButtonProps } from './Button';
import { Glass, LIQUID_GLASS, SystemGlass, useOnGlass } from './Glass';
import { nativeBar, nativeModal } from './nativeBar';
import { barOf } from './Surface';
import { Text } from './Text';

/**
 * Pílula de vidro dos botões da barra. Do iOS 26 em diante, quem a desenha é o próprio sistema; antes dele, o app. No
 * cabeçalho das abas, os botões já estão numa.
 */
function Pill({ text, children }: { text?: boolean; children: ReactNode }) {
  const onGlass = useOnGlass();
  if (onGlass) return children;
  if (LIQUID_GLASS) return <SystemGlass>{children}</SystemGlass>;
  return (
    <Glass testID="pilula" style={[styles.pill, text && styles.textPill]}>
      {children}
    </Glass>
  );
}

/** Botão de voltar, antes do iOS 26: o do sistema não teria a pílula. */
const Back = ({ canGoBack }: { canGoBack?: boolean }) =>
  canGoBack ? headerIcons([{ icon: 'back', label: 'Voltar', onPress: goBack }]) : null;

/**
 * Barra de navegação das telas em pilha e das folhas: na cor da tela, sem linha, com os botões em pílulas de vidro e a seta
 * de voltar no traço dos outros ícones. `Page` a deixa na cor da tela.
 */
export const stackHeaderOptions = {
  ...barOf(colors.background),
  headerTintColor: colors.action,
  headerTitleStyle: {
    fontWeight: typography.heading.fontWeight,
    fontSize: typography.heading.fontSize,
    color: colors.text,
  },
  headerBackIcon: { type: 'image', source: require('../../assets/imagens/voltar.png') },
  headerBackButtonDisplayMode: 'minimal',
  headerLeft: LIQUID_GLASS ? undefined : Back,
  headerShadowVisible: false,
  ...nativeBar,
} as const;

const noBack = () => null;

/** Área escolhida no menu fixo do iPad: é uma tela principal, sem para onde voltar. */
export const AreaScreen = createContext(false);
export const backOptions = (area: boolean) => ({
  headerBackVisible: area ? false : undefined,
  headerLeft: area ? noBack : stackHeaderOptions.headerLeft,
});

/** O começo da barra, para a tela que põe ali outro botão e depois o devolve. */
export const useHeaderLeft = () => (use(AreaScreen) ? noBack : stackHeaderOptions.headerLeft);

/** Formulário longo: folha nativa do iPhone, que fecha arrastando para baixo, sem botão na barra. */
export const modalOptions = {
  ...barOf(layers.page[1]),
  presentation: 'modal',
  headerLeft: noBack,
  ...nativeModal,
} as const;

/** Botão de texto da barra ("Fechar", "Todas"), em preto como os de ícone. */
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
    <Pill text>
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
    </Pill>
  );
}

/**
 * Ícones de ação da barra, para `headerRight`. Com `menu`, o toque abre o menu do iPhone, que sai do próprio botão. É uma
 * função, e não um componente, para devolver nada quando nenhum aparece: um elemento vazio ainda ganharia uma pílula.
 */
export function headerIcons(items: (IconButtonProps & { hidden?: boolean })[]) {
  const visible = items.filter(({ hidden }) => !hidden);
  if (!visible.length) return null;
  return (
    <Pill>
      <View style={styles.icons}>
        {visible.map(({ hidden: _hidden, ...item }) => (
          <IconButton key={item.label} {...item} />
        ))}
      </View>
    </Pill>
  );
}

const styles = StyleSheet.create({
  pill: { minHeight: size.touch, justifyContent: 'center', borderRadius: size.touch / 2 },
  textPill: { paddingHorizontal: space.md },
  button: { minHeight: 32, justifyContent: 'center', paddingHorizontal: space.xs },
  title: { color: colors.action },
  faded: { opacity: 0.5 },
  icons: { flexDirection: 'row', alignItems: 'center' },
});
