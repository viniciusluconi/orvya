import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, column, size, space, type Color } from '@/theme';
import { Text } from './Text';

type Side = ((props: { canGoBack: boolean; tintColor?: Color }) => React.ReactNode) | undefined;

/** As opções de uma tela que a barra do app lê: as mesmas da barra do sistema. */
export interface HeaderOptions {
  title?: string;
  headerTitle?: unknown;
  headerLeft?: unknown;
  headerRight?: unknown;
  headerStyle?: unknown;
}

/**
 * Barra das telas no Android: na cor da tela, com os botões em pílulas, como no iPhone, e o título à esquerda, ao lado do botão
 * de voltar, como nos apps do Android. Numa folha (`sheet`), não há a hora em cima.
 */
export function ScreenHeader({
  options,
  canGoBack,
  sheet,
}: {
  options: HeaderOptions;
  canGoBack: boolean;
  sheet?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const { title, headerTitle, headerStyle } = options;
  const left = (options.headerLeft as Side)?.({ canGoBack }) ?? null;
  const right = (options.headerRight as Side)?.({ canGoBack }) ?? null;
  const text = typeof headerTitle === 'string' ? headerTitle : (title ?? '');
  const background = (headerStyle as { backgroundColor?: Color } | undefined)?.backgroundColor;
  return (
    <View
      style={[
        !sheet && { paddingTop: insets.top + space.xs, backgroundColor: background ?? colors.background },
      ]}
    >
      <View style={[styles.row, sheet && styles.sheet]}>
        {left}
        <Text variant="heading" accessibilityRole="header" numberOfLines={1} style={styles.title}>
          {text}
        </Text>
        {right}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    ...column,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: size.touch + space.md,
    paddingHorizontal: space.lg,
  },
  sheet: { paddingBottom: space.xs },
  title: { flex: 1 },
});
