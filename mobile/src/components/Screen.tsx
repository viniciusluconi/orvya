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
import {
  alpha,
  colors,
  column,
  gradient,
  radius,
  size,
  space,
  useLayout,
  useWindowControls,
  WHITE_PAGES,
} from '@/theme';
import { useBottomSpace } from './BottomSpace';
import { Button, IconButton } from './Button';
import { DrawnGlass, Glass } from './Glass';
import { KeyboardScroll } from './KeyboardScroll';
import { SkeletonRows } from './Loading';
import { LastRow } from './Row';
import { useSideDrawer } from './SideDrawer';
import { ErrorState } from './States';
import { Block, InBlock, Page, useBackdrop, useBlockLift, useFill, useGrouped } from './Surface';
import { Text } from './Text';

/** Cabeçalho das telas de abertura das abas: o botão do menu lateral, o título e as ações, em botões de vidro. */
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
  const drawer = useSideDrawer();
  const backdrop = useBackdrop();
  const controls = useWindowControls();
  const { docked } = useLayout();
  return (
    <View style={[styles.header, { paddingTop: insets.top + space.xs, backgroundColor: backdrop }]}>
      {/* Antes dos botões, para não apagar a sombra do vidro deles. */}
      <Fade edge="bottom" height={space.md} />
      <View style={[styles.headerRow, !docked && !!controls && { paddingLeft: controls }]}>
        {drawer && !leading && (
          <Glass interactive style={styles.headerMenu}>
            <IconButton icon="menu" label="Abrir o menu" onPress={drawer.open} />
          </Glass>
        )}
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
        {actions && (
          <Glass interactive style={styles.headerActions}>
            {actions}
          </Glass>
        )}
      </View>
    </View>
  );
}

/**
 * O que rola some aos poucos ao chegar numa barra fixa, na cor da tela, como nas barras do iOS. `edge` é o lado da barra em
 * que o esmaecido começa. Em pontos: em porcentagem, o iPhone conta a partir de dentro dos respiros, e ele sairia do lugar.
 */
export function Fade({ edge, height }: { edge: 'top' | 'bottom'; height: number }) {
  const backdrop = useBackdrop();
  return (
    <View
      pointerEvents="none"
      style={[
        styles.fade,
        { height, [edge]: -height },
        gradient(edge === 'bottom' ? 'to bottom' : 'to top', backdrop, alpha(backdrop, 0)),
      ]}
    />
  );
}

/** Faixa atrás do relógio, nas telas sem cabeçalho: o que rola ou sobe com o teclado não passa por cima dele. */
export function StatusBarCover() {
  const { top } = useSafeAreaInsets();
  return (
    <View pointerEvents="none" style={[styles.cover, { height: top, backgroundColor: useBackdrop() }]}>
      <Fade edge="bottom" height={space.md} />
    </View>
  );
}

export interface ScrollScreenProps {
  children: ReactNode;
  /** Tela em blocos: fundo cinza bem claro, até atrás da barra do iPhone. Dentro de uma `Page`, vale o fundo dela. */
  grouped?: boolean;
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
export function ScrollScreen({ grouped, ...props }: ScrollScreenProps) {
  const inside = useGrouped();
  if (grouped && !inside)
    return (
      <Page grouped>
        <ScrollArea {...props} />
      </Page>
    );
  return <ScrollArea {...props} />;
}

function ScrollArea({
  children,
  onRefresh,
  footer,
  flush,
  gap = space.lg,
  contentStyle,
  testID,
}: Omit<ScrollScreenProps, 'grouped'>) {
  const bottom = useBottomSpace();
  const refresh = useRefresh(onRefresh ?? (async () => undefined));
  return (
    <View style={[styles.fill, { backgroundColor: useBackdrop() }]}>
      <KeyboardScroll
        testID={testID}
        style={styles.fill}
        bottomOffset={(footer ? FOOTER_HEIGHT : 0) + space.xxl}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        refreshControl={onRefresh && <RefreshControl {...refresh} tintColor={colors.muted} />}
        contentContainerStyle={[
          styles.content,
          { gap, padding: flush ? 0 : space.lg, paddingBottom: (footer ? 0 : bottom) + space.xxl },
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
export const FOOTER_HEIGHT = size.large + space.md * 2;

/** Barra de ações no fim da tela. Sobe com o teclado, sem levar o respiro da área segura. */
export function Footer({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const insets = useSafeAreaInsets();
  const bottom = Math.max(insets.bottom, space.md);
  return (
    <KeyboardStickyView offset={{ closed: 0, opened: bottom - space.md }}>
      <View style={[styles.footerBar, { paddingBottom: bottom, backgroundColor: useBackdrop() }]}>
        <Fade edge="top" height={space.lg} />
        <View style={[styles.footer, style]}>{children}</View>
      </View>
    </KeyboardStickyView>
  );
}

/**
 * Linha de uma lista. Numa tela em blocos, as linhas formam um bloco só, com os cantos na primeira e na última; no branco,
 * vão de ponta a ponta. Onde a própria página é branca, cada linha de uma tela em blocos é um bloco.
 */
function Cell({ first, last, children }: { first: boolean; last: boolean; children: ReactNode }) {
  const grouped = useGrouped();
  const lift = useBlockLift();
  const row = (
    <LastRow value={last || (WHITE_PAGES && grouped)}>
      <DrawnGlass>{children}</DrawnGlass>
    </LastRow>
  );
  const backgroundColor = useFill();
  if (!grouped) return row;
  if (WHITE_PAGES)
    return (
      <View
        style={[styles.cell, styles.cellFirst, styles.cellLast, styles.cellAlone, lift, { backgroundColor }]}
      >
        <InBlock>{row}</InBlock>
      </View>
    );
  return (
    <View style={[styles.cell, { backgroundColor }, first && styles.cellFirst, last && styles.cellLast]}>
      <InBlock>{row}</InBlock>
    </View>
  );
}

/** O esqueleto das linhas, no bloco em que elas vão aparecer. */
function ListSkeleton({ skeleton }: { skeleton?: ReactElement }) {
  const grouped = useGrouped();
  if (skeleton) return skeleton;
  return grouped ? (
    <Block style={styles.blockInset}>
      <SkeletonRows />
    </Block>
  ) : (
    <SkeletonRows />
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
  blocks,
  ...props
}: ListBase & {
  list: Pick<CursorList<T>, 'items' | 'query' | 'loadMore'>;
  /** Cada item já é um bloco: eles ficam soltos, e não num bloco só. */
  blocks?: boolean;
  renderItem: (item: T, index: number) => ReactElement;
  /** No lugar de recarregar só a lista, quando o cabeçalho também mostra dados (totais, contagens). */
  onRefresh?: () => Promise<unknown>;
} & Pick<FlatListProps<T>, 'extraData' | 'ItemSeparatorComponent' | 'onScrollToIndexFailed'>) {
  const bottom = useBottomSpace();
  const grouped = useGrouped();
  const { items, query, loadMore } = list;
  const refresh = useRefresh(onRefresh ?? (() => query.refetch()));
  const waiting = query.data === undefined;
  return (
    <FlatList
      {...props}
      testID={testID}
      data={waiting ? [] : items}
      keyExtractor={(item) => item.id}
      renderItem={({ item, index }) =>
        blocks ? (
          <DrawnGlass>{renderItem(item, index)}</DrawnGlass>
        ) : (
          <Cell first={index === 0} last={index === items.length - 1}>
            {renderItem(item, index)}
          </Cell>
        )
      }
      style={styles.fill}
      contentContainerStyle={[
        styles.list,
        { paddingBottom: bottom + space.xxl },
        // Sem nada em cima, o bloco da lista encostaria nas abas.
        grouped && !header && styles.first,
        contentStyle,
      ]}
      scrollIndicatorInsets={{ bottom }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={<RefreshControl {...refresh} tintColor={colors.muted} />}
      onEndReached={loadMore}
      onEndReachedThreshold={0.6}
      ListHeaderComponent={header}
      ListHeaderComponentStyle={styles.above}
      ListEmptyComponent={
        waiting ? (
          query.error ? (
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          ) : (
            <ListSkeleton skeleton={skeleton} />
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
  const bottom = useBottomSpace();
  const refresh = useRefresh(onRefresh);
  return (
    <SectionList<T, ListSection<T>>
      // Quem rola a lista de fora não conhece o tipo das linhas; sem o tipo aqui, `item` deixaria de ser `T`.
      ref={ref as Ref<SectionList<T, ListSection<T>>>}
      testID={testID}
      sections={sections}
      keyExtractor={(item) => item.id}
      renderItem={({ item, index, section }) => (
        <Cell first={index === 0} last={index === section.data.length - 1}>
          {renderItem(item, section as ListSection<T>)}
        </Cell>
      )}
      renderSectionHeader={({ section }) => (
        <DrawnGlass>
          {renderHeader ? (
            renderHeader(section as ListSection<T>)
          ) : (
            <GroupTitle title={section.title} count={section.data.length} />
          )}
        </DrawnGlass>
      )}
      stickySectionHeadersEnabled
      style={styles.fill}
      contentContainerStyle={[styles.list, { paddingBottom: bottom + space.xxl }, contentStyle]}
      scrollIndicatorInsets={{ bottom }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={<RefreshControl {...refresh} tintColor={colors.muted} />}
      ListHeaderComponent={header}
      ListHeaderComponentStyle={styles.above}
      ListEmptyComponent={
        error ? (
          <ErrorState error={error} onRetry={refresh.onRefresh} />
        ) : loading ? (
          <ListSkeleton skeleton={skeleton} />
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
    <View style={[styles.group, useGrouped() && styles.groupOverBlock, { backgroundColor: useBackdrop() }]}>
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
  // À frente das linhas e dos títulos fixos (que ficam em 10): eles cortariam a sombra do vidro da pesquisa num degrau.
  above: { zIndex: 11 },
  header: { zIndex: 1 },
  cover: { position: 'absolute', top: 0, left: 0, right: 0 },
  fade: { position: 'absolute', left: 0, right: 0 },
  headerRow: {
    ...column,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingHorizontal: space.lg,
  },
  headerTitles: { flex: 1, minWidth: 0 },
  headerMenu: { width: size.touch, height: size.touch, borderRadius: size.touch / 2 },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: size.touch,
    borderRadius: size.touch / 2,
  },
  content: { ...column, flexGrow: 1 },
  first: { paddingTop: space.md },
  list: { ...column, flexGrow: 1 },
  cell: {
    marginHorizontal: space.lg,
    overflow: 'hidden',
    borderCurve: 'continuous',
  },
  cellAlone: { marginBottom: space.md },
  cellFirst: { borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card },
  cellLast: { borderBottomLeftRadius: radius.card, borderBottomRightRadius: radius.card },
  blockInset: { marginHorizontal: space.lg },
  footerBar: { paddingHorizontal: space.lg, paddingTop: space.md },
  // No iPad, os botões acompanham a largura do conteúdo.
  footer: {
    flexDirection: 'row',
    gap: space.sm,
    width: '100%',
    maxWidth: size.content - space.lg * 2,
    alignSelf: 'center',
  },
  more: { paddingVertical: space.xl, alignItems: 'center', gap: space.md },
  group: { paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.sm },
  // Alinhado com o texto das linhas do bloco.
  groupOverBlock: { paddingHorizontal: space.lg * 2 },
  listHeader: { gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md },
});
