import type { ComponentRef, ReactElement, ReactNode, Ref } from 'react';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  SectionList,
  StyleSheet,
  View,
  type FlatListProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { KeyboardStickyView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRefresh, type CursorList } from '@/lib/lists';
import { colors, hairline, size, space } from '@/theme';
import { Button } from './Button';
import { KeyboardScroll } from './KeyboardScroll';
import { SkeletonRows } from './Loading';
import { ErrorState } from './States';
import { Text } from './Text';

/** Cabeçalho das telas de abertura das abas: título como no web, à esquerda, e as ações à direita. */
export function TabHeader({
  title,
  subtitle,
  leading,
  actions,
}: {
  title: string;
  subtitle?: string;
  leading?: ReactNode;
  actions?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: insets.top + space.xs }]}>
      <View style={styles.headerRow}>
        {leading}
        <View style={styles.headerTitles}>
          <Text
            variant="title"
            accessibilityRole="header"
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            {title}
          </Text>
          {!!subtitle && (
            <Text variant="small" tone="muted" numberOfLines={1}>
              {subtitle}
            </Text>
          )}
        </View>
        {actions && <View style={styles.headerActions}>{actions}</View>}
      </View>
    </View>
  );
}

export interface ScrollScreenProps {
  children: ReactNode;
  /** Recarrega os dados ao puxar a tela. */
  onRefresh?: () => Promise<unknown>;
  /** Barra fixa no fim da tela, acima do teclado e da área segura. */
  footer?: ReactNode;
  /** Conteúdo encostado nas laterais. */
  flush?: boolean;
  gap?: number;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * Tela que rola, com puxar para atualizar, teclado e largura de leitura no iPad. Num formulário sem `footer`, o botão
 * principal vai dentro de `MainAction`, para o teclado não o cobrir.
 */
export function ScrollScreen({
  children,
  onRefresh,
  footer,
  flush,
  gap = space.lg,
  contentStyle,
  testID,
}: ScrollScreenProps) {
  const insets = useSafeAreaInsets();
  const refresh = useRefresh(onRefresh ?? (async () => undefined));
  return (
    <View style={styles.screen}>
      <KeyboardScroll
        testID={testID}
        style={styles.fill}
        bottomOffset={(footer ? FOOTER_HEIGHT : 0) + space.xxl}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        refreshControl={onRefresh && <RefreshControl {...refresh} tintColor={colors.muted} />}
        contentContainerStyle={[
          styles.content,
          { gap, padding: flush ? 0 : space.lg, paddingBottom: (footer ? 0 : insets.bottom) + space.xxl },
          contentStyle,
        ]}
      >
        {children}
      </KeyboardScroll>
      {footer && <Footer>{footer}</Footer>}
    </View>
  );
}

/** Altura da barra de ações sem a área segura, para o campo em uso não ficar escondido atrás dela. */
export const FOOTER_HEIGHT = 48 + space.md * 2;

/** Barra de ações no fim da tela. Sobe com o teclado, sem levar o respiro da área segura. */
export function Footer({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const insets = useSafeAreaInsets();
  const bottom = Math.max(insets.bottom, space.md);
  return (
    <KeyboardStickyView offset={{ closed: 0, opened: bottom - space.md }}>
      <View style={[styles.footerBar, { paddingBottom: bottom }]}>
        <View style={[styles.footer, style]}>{children}</View>
      </View>
    </KeyboardStickyView>
  );
}

interface ListBase {
  /** Pesquisa, abas e filtros, acima das linhas e junto da rolagem. */
  header?: ReactElement;
  /** Estado vazio. */
  empty: ReactElement;
  skeleton?: ReactElement;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

/** Lista paginada: carregando, erro, vazio, sem conexão, puxar para atualizar e mais itens ao chegar no fim. */
export function PagedList<T extends { id: string }>({
  list,
  renderItem,
  header,
  empty,
  skeleton,
  contentStyle,
  testID,
  onRefresh,
  ...props
}: ListBase & {
  list: Pick<CursorList<T>, 'items' | 'query' | 'loadMore'>;
  renderItem: (item: T, index: number) => ReactElement;
  /** No lugar de recarregar só a lista, quando o cabeçalho também mostra dados (totais, contagens). */
  onRefresh?: () => Promise<unknown>;
} & Pick<FlatListProps<T>, 'extraData' | 'ItemSeparatorComponent' | 'onScrollToIndexFailed'>) {
  const insets = useSafeAreaInsets();
  const { items, query, loadMore } = list;
  const refresh = useRefresh(onRefresh ?? (() => query.refetch()));
  const waiting = query.data === undefined;
  return (
    <FlatList
      {...props}
      testID={testID}
      data={waiting ? [] : items}
      keyExtractor={(item) => item.id}
      renderItem={({ item, index }) => renderItem(item, index)}
      style={styles.fill}
      contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + space.xxl }, contentStyle]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={<RefreshControl {...refresh} tintColor={colors.muted} />}
      onEndReached={loadMore}
      onEndReachedThreshold={0.6}
      ListHeaderComponent={header}
      ListEmptyComponent={
        waiting ? (
          query.error ? (
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          ) : (
            (skeleton ?? <SkeletonRows />)
          )
        ) : (
          empty
        )
      }
      ListFooterComponent={<ListFooter query={query} visible={items.length > 0} />}
    />
  );
}

function ListFooter({ query, visible }: { query: CursorList<{ id: string }>['query']; visible: boolean }) {
  if (!visible) return null;
  if (query.isFetchingNextPage) return <ActivityIndicator color={colors.muted} style={styles.more} />;
  if (query.isFetchNextPageError)
    return (
      <View style={styles.more}>
        <Text tone="muted" align="center">
          Não foi possível carregar mais itens.
        </Text>
        <Button title="Tentar novamente" variant="neutral" onPress={() => void query.fetchNextPage()} />
      </View>
    );
  return null;
}

export interface ListSection<T> {
  key: string;
  title: string;
  data: T[];
}

/** Lista dividida em grupos com título fixo ao rolar (dias da agenda, tipos de busca), inteira ou, com `more`, paginada. */
export function GroupedList<T extends { id: string }>({
  sections,
  renderItem,
  renderHeader,
  loading,
  error,
  onRefresh,
  header,
  empty,
  skeleton,
  contentStyle,
  testID,
  more,
  footer,
  ref,
}: ListBase & {
  sections: ListSection<T>[];
  renderItem: (item: T, section: ListSection<T>) => ReactElement;
  renderHeader?: (section: ListSection<T>) => ReactElement;
  loading?: boolean;
  error?: unknown;
  onRefresh: () => Promise<unknown>;
  /** Lista paginada: pede a próxima página ao chegar perto do fim. */
  more?: Pick<CursorList<T>, 'query' | 'loadMore'>;
  /** Depois das linhas, junto da rolagem. */
  footer?: ReactElement;
  /** Para rolar a lista de fora (ex.: `useScrollToTop`, na abertura de uma aba). */
  ref?: Ref<ComponentRef<typeof SectionList>>;
}) {
  const insets = useSafeAreaInsets();
  const refresh = useRefresh(onRefresh);
  return (
    <SectionList<T, ListSection<T>>
      // Quem rola a lista de fora não conhece o tipo das linhas; sem o tipo aqui, `item` deixaria de ser `T`.
      ref={ref as Ref<SectionList<T, ListSection<T>>>}
      testID={testID}
      sections={sections}
      keyExtractor={(item) => item.id}
      renderItem={({ item, section }) => renderItem(item, section as ListSection<T>)}
      renderSectionHeader={({ section }) =>
        renderHeader ? (
          renderHeader(section as ListSection<T>)
        ) : (
          <GroupTitle title={section.title} count={section.data.length} />
        )
      }
      stickySectionHeadersEnabled
      style={styles.fill}
      contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + space.xxl }, contentStyle]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={<RefreshControl {...refresh} tintColor={colors.muted} />}
      ListHeaderComponent={header}
      ListEmptyComponent={
        error ? (
          <ErrorState error={error} onRetry={refresh.onRefresh} />
        ) : loading ? (
          (skeleton ?? <SkeletonRows />)
        ) : (
          empty
        )
      }
      onEndReached={more?.loadMore}
      onEndReachedThreshold={1}
      ListFooterComponent={
        <View>
          {more && <ListFooter query={more.query} visible={sections.length > 0} />}
          {footer}
        </View>
      }
    />
  );
}

/** Título de grupo numa lista. */
export function GroupTitle({ title, count, tone }: { title: string; count?: number; tone?: 'danger' }) {
  return (
    <View style={styles.group}>
      <Text variant="strong" tone={tone ?? 'default'} accessibilityRole="header">
        {count === undefined ? title : `${title} (${count.toLocaleString('pt-BR')})`}
      </Text>
    </View>
  );
}

/** Área acima das linhas de uma lista: pesquisa, filtros e etiquetas, com os respiros do web. */
export function ListHeader({ children }: { children: ReactNode }) {
  return <View style={styles.listHeader}>{children}</View>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  screen: { flex: 1, backgroundColor: colors.background },
  header: {
    backgroundColor: colors.background,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 52,
    paddingLeft: space.lg,
    paddingRight: space.sm,
  },
  headerTitles: { flex: 1, minWidth: 0 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  content: { flexGrow: 1, width: '100%', maxWidth: size.content, alignSelf: 'center' },
  list: { flexGrow: 1, width: '100%', maxWidth: 900, alignSelf: 'center' },
  footerBar: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    borderTopWidth: hairline,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
  },
  // No iPad, os botões acompanham a largura do conteúdo.
  footer: {
    flexDirection: 'row',
    gap: space.sm,
    width: '100%',
    maxWidth: size.content - space.lg * 2,
    alignSelf: 'center',
  },
  more: { paddingVertical: space.xl, alignItems: 'center', gap: space.md },
  group: {
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
    paddingBottom: space.sm,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
    backgroundColor: colors.background,
  },
  listHeader: { gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md },
});
