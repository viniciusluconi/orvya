import { Fragment, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors, size, space, useLayout, type Color } from '@/theme';
import { Icon, type IconName } from './Icon';
import { Block, Divider } from './Surface';
import { Text } from './Text';

/** Bloco com título: branco, com uma sombra leve e sem contorno. */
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

export function ProgressBar({ value, color = colors.link }: { value: number; color?: Color }) {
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

/**
 * Pares de rótulo e valor, um embaixo do outro, em duas colunas no iPad; com `inline`, o valor fica ao lado do rótulo.
 */
export function Details({ items, inline }: { items: Detail[]; inline?: boolean }) {
  const { wide } = useLayout();
  const visible = items.filter((item) => !item.hidden);
  return (
    <View style={inline ? undefined : [styles.details, wide && styles.pairs]}>
      {visible.map((item, index) => {
        const value = item.value === null || item.value === undefined || item.value === '' ? '—' : item.value;
        return (
          <Fragment key={item.label}>
            {inline && index > 0 && <Divider />}
            <View style={inline ? styles.detailInline : [styles.detail, wide && styles.half]}>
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

const styles = StyleSheet.create({
  fill: { flex: 1 },
  card: { paddingVertical: space.lg, gap: space.md },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, paddingHorizontal: space.lg },
  icon: { marginTop: 1 },
  titles: { flex: 1, gap: 2 },
  // Mais altos que o título, os botões entram no respiro do bloco, que não muda de altura.
  action: { marginVertical: -5 },
  inset: { paddingHorizontal: space.lg },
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
  pairs: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 0 },
  half: { width: '50%', paddingRight: space.lg },
  detailInline: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md, paddingVertical: 11 },
  detailLabel: { flexShrink: 0, maxWidth: '50%' },
  section: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: size.control },
});
