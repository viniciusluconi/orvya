import { Children, cloneElement, Fragment, type ReactElement, type ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { colors, size, space } from '@/theme';
import { Icon, type IconName } from './Icon';
import { Skeleton } from './Loading';
import { Block, blockShape, Divider, useFill } from './Surface';
import { Text } from './Text';

/** Bloco com título: branco sobre o cinza da tela, sem contorno. */
export function Card({
  title,
  icon,
  meta,
  action,
  children,
  flush,
  style,
}: {
  title?: string;
  icon?: IconName;
  /** Linha de apoio abaixo do título. */
  meta?: string;
  /** Botão à direita do título. */
  action?: ReactNode;
  children?: ReactNode;
  /** Conteúdo encostado nas laterais, para linhas que vão de ponta a ponta. */
  flush?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Block style={[styles.card, style]}>
      {(title || action) && (
        <View style={styles.header}>
          {icon && <Icon name={icon} color={colors.muted} style={styles.icon} />}
          <View style={styles.titles}>
            {!!title && (
              <Text variant="heading" accessibilityRole="header">
                {title}
              </Text>
            )}
            {!!meta && <Text tone="muted">{meta}</Text>}
          </View>
          {action && <View style={styles.action}>{action}</View>}
        </View>
      )}
      {children !== undefined && <View style={!flush && styles.inset}>{children}</View>}
    </Block>
  );
}

/** Número em destaque com rótulo, dica e barra de proporção opcional. */
export function Kpi({
  label,
  value,
  hint,
  tone = 'default',
  share,
  loading,
  onPress,
  arrow = true,
  accessibilityLabel,
  style,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'default' | 'success' | 'warning' | 'danger';
  /** Fração de 0 a 1 mostrada na barra. */
  share?: number;
  loading?: boolean;
  onPress?: () => void;
  /** Seta de que o toque abre algo. */
  arrow?: boolean;
  /** Leitura em voz alta, quando o texto da tela não serve (ex.: valor oculto). */
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const fill = useFill();
  const spoken = accessibilityLabel ?? `${label}: ${value}${hint ? `, ${hint}` : ''}`;
  const bar = {
    default: colors.primary,
    success: colors.success,
    warning: colors.warning,
    danger: colors.danger,
  }[tone];
  const content = (
    <>
      <View style={styles.kpiLabel}>
        <Text tone="muted" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85} style={styles.fill}>
          {label}
        </Text>
        {onPress && arrow && <Icon name="angle-right" size="small" color={colors.subtle} />}
      </View>
      {loading ? (
        <Skeleton width={96} height={28} />
      ) : (
        <Text
          variant="section"
          tone={tone === 'success' ? 'success' : tone === 'danger' ? 'danger' : 'default'}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.6}
        >
          {value}
        </Text>
      )}
      {!!hint && (
        <Text variant="small" tone="muted">
          {hint}
        </Text>
      )}
      {share !== undefined && <ProgressBar value={share} color={bar} />}
    </>
  );
  if (!onPress)
    return (
      <View accessible accessibilityLabel={spoken} style={[styles.kpi, { backgroundColor: fill }, style]}>
        {content}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken}
      onPress={onPress}
      style={({ pressed }) => [
        styles.kpi,
        { backgroundColor: pressed ? colors.neutralPressed : fill },
        style,
      ]}
    >
      {content}
    </Pressable>
  );
}

/**
 * `Kpi` em grade, com a mesma altura em cada linha: dois por linha no iPhone, quatro no iPad e um por linha com a tela
 * estreita ou a letra grande. Os filhos recebem o tamanho por `style`.
 */
export function KpiGrid({
  children,
  style,
}: {
  children: ReactElement<{ style?: StyleProp<ViewStyle> }> | ReactElement<{ style?: StyleProp<ViewStyle> }>[];
  style?: StyleProp<ViewStyle>;
}) {
  const { fontScale } = useWindowDimensions();
  const cell = {
    flexGrow: 1,
    flexBasis: KPI_WIDTH * Math.min(1.4, Math.max(1, fontScale)),
    // Com dois por linha, sobra largura para valores de seis algarismos sem diminuir a letra.
    paddingHorizontal: space.md,
  };
  return (
    <View style={[styles.grid, style]}>
      {Children.map(children, (child) => cloneElement(child, { style: [cell, child.props.style] }))}
    </View>
  );
}

export function ProgressBar({ value, color = colors.primary }: { value: number; color?: string }) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={styles.track}
    >
      <View style={[styles.bar, { width: `${percent}%`, backgroundColor: color }]} />
    </View>
  );
}

export { Divider };

export interface Detail {
  label: string;
  /** Texto ou conteúdo próprio; vazio aparece como "—". */
  value: ReactNode;
  /** Não mostra a linha. */
  hidden?: boolean;
}

/** Pares de rótulo e valor, um embaixo do outro (ou lado a lado, com `inline`). */
export function Details({ items, inline }: { items: Detail[]; inline?: boolean }) {
  const visible = items.filter((item) => !item.hidden);
  return (
    <View style={inline ? undefined : styles.details}>
      {visible.map((item, index) => {
        const value = item.value === null || item.value === undefined || item.value === '' ? '—' : item.value;
        return (
          <Fragment key={item.label}>
            {inline && index > 0 && <Divider />}
            <View style={inline ? styles.detailInline : styles.detail}>
              <Text tone="muted" style={inline && styles.detailLabel}>
                {item.label}
              </Text>
              {typeof value === 'string' || typeof value === 'number' ? (
                <Text selectable align={inline ? 'right' : undefined} style={inline && styles.fill}>
                  {String(value)}
                </Text>
              ) : (
                value
              )}
            </View>
          </Fragment>
        );
      })}
    </View>
  );
}

/** Dados de um registro num bloco, um por linha. As linhas já têm o respiro delas: o bloco só completa o do alto e o do fim. */
export function DetailsCard({ title, items }: { title?: string; items: Detail[] }) {
  return (
    <Card title={title} style={title ? styles.titled : styles.rows}>
      <Details inline items={items} />
    </Card>
  );
}

/** Título de seção entre blocos ou linhas, com ação opcional. */
export function SectionTitle({
  title,
  action,
  style,
}: {
  title: string;
  action?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.section, style]}>
      <Text variant="heading" accessibilityRole="header" style={styles.fill}>
        {title}
      </Text>
      {action}
    </View>
  );
}

/** Menor largura de um indicador na grade, com a letra no tamanho normal. */
const KPI_WIDTH = 156;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  card: { paddingVertical: space.lg, gap: space.md },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, paddingHorizontal: space.lg },
  icon: { marginTop: 1 },
  titles: { flex: 1, gap: 2 },
  // Mais altos que o título, os botões entram no respiro do bloco, que não muda de altura.
  action: { marginVertical: -5 },
  inset: { paddingHorizontal: space.lg },
  kpi: { ...blockShape, padding: space.lg, gap: space.xs },
  kpiLabel: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  track: {
    height: 4,
    marginTop: space.sm,
    borderRadius: 2,
    backgroundColor: colors.neutral,
    overflow: 'hidden',
  },
  bar: { height: 4, borderRadius: 2 },
  rows: { paddingVertical: space.xs },
  titled: { gap: space.xs, paddingBottom: space.xs },
  details: { gap: space.md },
  detail: { gap: space.xs },
  detailInline: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md, paddingVertical: 11 },
  detailLabel: { flexShrink: 0, maxWidth: '50%' },
  section: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: size.control },
});
