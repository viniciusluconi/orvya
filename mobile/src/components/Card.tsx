import { Fragment, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors, hairline, radius, space } from '@/theme';
import { Icon, type IconName } from './Icon';
import { Skeleton } from './Loading';
import { Text } from './Text';

/** Cartão do web: branco, contorno fino, cantos de 12 e respiro de 20. */
export function Card({
  title,
  icon,
  meta,
  action,
  children,
  flush,
  compact,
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
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const inset = compact ? space.lg : space.xl;
  return (
    <View style={[styles.card, { paddingVertical: inset, gap: compact ? space.md : space.lg }, style]}>
      {(title || action) && (
        <View style={[styles.header, { paddingHorizontal: inset }]}>
          {icon && <Icon name={icon} size={20} color={colors.muted} />}
          <View style={styles.titles}>
            {!!title && (
              <Text variant="heading" accessibilityRole="header">
                {title}
              </Text>
            )}
            {!!meta && (
              <Text variant="support" tone="muted">
                {meta}
              </Text>
            )}
          </View>
          {action && <View style={styles.action}>{action}</View>}
        </View>
      )}
      {children !== undefined && (
        <View style={flush ? undefined : { paddingHorizontal: inset }}>{children}</View>
      )}
    </View>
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
  style?: StyleProp<ViewStyle>;
}) {
  const bar = {
    default: colors.primary,
    success: colors.success,
    warning: colors.warning,
    danger: colors.danger,
  }[tone];
  const content = (
    <>
      <View style={styles.kpiLabel}>
        <Text variant="support" tone="muted" numberOfLines={1} style={styles.fill}>
          {label}
        </Text>
        {onPress && <Icon name="angle-right" size={18} color={colors.muted} />}
      </View>
      {loading ? (
        <Skeleton width={96} height={28} />
      ) : (
        <Text
          variant="section"
          tone={tone === 'success' ? 'success' : tone === 'danger' ? 'danger' : 'default'}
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
  if (!onPress) return <View style={[styles.card, styles.kpi, style]}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}${hint ? `, ${hint}` : ''}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        styles.kpi,
        pressed && { backgroundColor: colors.pressed },
        style,
      ]}
    >
      {content}
    </Pressable>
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

export function Divider({ inset = 0 }: { inset?: number }) {
  return <View style={[styles.divider, { marginLeft: inset }]} />;
}

/** Título de seção entre cartões ou linhas, com ação opcional. */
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

const styles = StyleSheet.create({
  fill: { flex: 1 },
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    backgroundColor: colors.background,
    overflow: 'hidden',
  },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  titles: { flex: 1, gap: 2 },
  action: { marginVertical: -7, marginRight: -8 },
  kpi: { padding: space.lg, gap: space.xs },
  kpiLabel: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  track: {
    height: 4,
    marginTop: space.sm,
    borderRadius: 2,
    backgroundColor: colors.neutral,
    overflow: 'hidden',
  },
  bar: { height: 4, borderRadius: 2 },
  details: { gap: space.md },
  detail: { gap: space.xs },
  detailInline: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md, paddingVertical: 10 },
  detailLabel: { flexShrink: 0, maxWidth: '50%' },
  divider: { height: hairline, backgroundColor: colors.border },
  section: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 38 },
});
