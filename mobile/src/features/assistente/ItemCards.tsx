import { Pressable, StyleSheet, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { alpha, colors, hairline, radius, space } from '@/theme';
import { Inlines, type Base } from './Inline';
import { itemIcon, parseItems, settleItems, showsKind, type Item } from './itemBlock';
import { LabeledRow, labelWidth } from './LabeledRow';
import { openAnswerLink } from './links';
import { parseInline, plainText, type Inline } from './markdown';

const VALUE: Base = { fontSize: 13, lineHeight: 18, accent: colors.primary };
const NOTE: Base = { ...VALUE, color: colors.muted };

/** Registros do Orvya dentro da resposta: o tipo e o nome, que abre o registro, e as linhas do que importa nele. */
export function ItemCards({ code, partial }: { code: string; partial?: boolean }) {
  const items = parseItems(partial ? settleItems(code) : code);
  if (!items.length) return null;
  const width = labelWidth(items.flatMap((item) => item.rows.map((row) => row.label)));
  return (
    <View style={styles.card}>
      {items.map((item, index) => (
        <ItemCard key={index} item={item} width={width} divided={index > 0} />
      ))}
    </View>
  );
}

const linkIn = (nodes: Inline[]) => nodes.find((node) => node.t === 'link')?.href ?? null;

function ItemCard({ item, width, divided }: { item: Item; width: number; divided: boolean }) {
  const title = parseInline(item.title);
  const name = plainText(title);
  const href = linkIn(title);
  return (
    <View style={[styles.item, divided && styles.divided]}>
      <Pressable
        accessible
        accessibilityRole={href ? 'link' : undefined}
        accessibilityLabel={showsKind(item.kind, name) ? `${item.kind}: ${name}` : name}
        disabled={!href}
        hitSlop={{ top: space.sm, bottom: space.xs, left: space.md, right: space.md }}
        onPress={() => href && openAnswerLink(href)}
        style={({ pressed }) => [styles.head, pressed && styles.pressed]}
      >
        <Icon name={itemIcon(item.kind)} size={16} color={colors.primary} style={styles.icon} />
        <Text style={styles.title}>
          {showsKind(item.kind, name) && <Text tone="muted">{`${item.kind} · `}</Text>}
          <Text variant="medium">{name}</Text>
        </Text>
        {href && <Icon name="angle-right" size={16} color={colors.subtle} style={styles.icon} />}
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
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    paddingHorizontal: space.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    backgroundColor: alpha(colors.neutral, 0.5),
  },
  item: { gap: space.xs, paddingVertical: space.sm + 2 },
  divided: { borderTopWidth: hairline, borderTopColor: colors.border },
  head: { flexDirection: 'row', gap: space.sm - 2 },
  pressed: { opacity: 0.6 },
  icon: { marginTop: 2 },
  title: { flex: 1 },
});
