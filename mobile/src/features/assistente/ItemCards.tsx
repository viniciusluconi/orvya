import { Pressable, StyleSheet, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { Block, RowLine } from '@/components/Surface';
import { Text } from '@/components/Text';
import { colors, measureOf, space, typography } from '@/theme';
import { Inlines, type Base } from './Inline';
import { itemIcon, parseItems, settleItems, showsKind, type Item } from './itemBlock';
import { LabeledRow, labelWidth } from './LabeledRow';
import { openAnswerLink } from './links';
import { parseInline, plainText, type Inline } from './markdown';

const VALUE: Base = { ...measureOf(typography.small), accent: colors.primary };
const NOTE: Base = { ...VALUE, color: colors.muted };

/** Registros do Orvya dentro da resposta: o tipo e o nome, que abre o registro, e as linhas do que importa nele. */
export function ItemCards({ code, partial }: { code: string; partial?: boolean }) {
  const items = parseItems(partial ? settleItems(code) : code);
  if (!items.length) return null;
  const width = labelWidth(items.flatMap((item) => item.rows.map((row) => row.label)));
  return (
    <Block>
      {items.map((item, index) => (
        <ItemCard key={index} item={item} width={width} last={index === items.length - 1} />
      ))}
    </Block>
  );
}

const linkIn = (nodes: Inline[]) => nodes.find((node) => node.t === 'link')?.href ?? null;

function ItemCard({ item, width, last }: { item: Item; width: number; last: boolean }) {
  const title = parseInline(item.title);
  const name = plainText(title);
  const href = linkIn(title);
  return (
    <View style={styles.item}>
      <Pressable
        accessible
        accessibilityRole={href ? 'link' : undefined}
        accessibilityLabel={showsKind(item.kind, name) ? `${item.kind}: ${name}` : name}
        disabled={!href}
        hitSlop={{ top: space.sm, bottom: space.xs, left: space.md, right: space.md }}
        onPress={() => href && openAnswerLink(href)}
        style={({ pressed }) => [styles.head, pressed && styles.pressed]}
      >
        <Icon name={itemIcon(item.kind)} size="small" color={colors.muted} style={styles.icon} />
        <Text style={styles.title}>
          {showsKind(item.kind, name) && <Text tone="muted">{`${item.kind} · `}</Text>}
          <Text variant="medium">{name}</Text>
        </Text>
        {href && <Icon name="angle-right" size="small" color={colors.subtle} style={styles.icon} />}
      </Pressable>
      {item.rows.map((row, index) =>
        row.label === null ? (
          <Text key={index}>
            <Inlines nodes={row.value} base={NOTE} />
          </Text>
        ) : (
          <LabeledRow key={index} label={row.label} width={width}>
            <Text>
              <Inlines nodes={row.value} base={VALUE} />
            </Text>
          </LabeledRow>
        ),
      )}
      {!last && <RowLine end={space.lg} />}
    </View>
  );
}

const styles = StyleSheet.create({
  item: { gap: space.xs, paddingHorizontal: space.lg, paddingVertical: space.md },
  head: { flexDirection: 'row', gap: space.sm - 2 },
  pressed: { opacity: 0.6 },
  icon: { marginTop: 2 },
  title: { flex: 1 },
});
