import { StyleSheet, View } from 'react-native';
import { Skeleton } from '@/components/Loading';
import { Text, type TextTone } from '@/components/Text';
import { money } from '@/lib/format';
import { colors, hairline, radius, space } from '@/theme';

export interface Total {
  label: string;
  /** Decimal da API; sem valor, "—". */
  value: string | null | undefined;
  tone?: TextTone;
}

/** Totais num cartão só, um por linha: os rótulos do web são longos e não caberiam lado a lado no celular. */
export function Totals({ items, loading }: { items: Total[]; loading?: boolean }) {
  return (
    <View style={styles.card}>
      {items.map(({ label, value, tone }, index) => {
        const text = value === null || value === undefined ? '—' : money(value);
        return (
          <View
            key={label}
            accessible
            accessibilityLabel={loading ? `${label}: carregando` : `${label}: ${text}`}
            style={[styles.row, index > 0 && styles.divided]}
          >
            <Text variant="support" tone="muted" style={styles.label}>
              {label}
            </Text>
            {loading ? (
              <Skeleton width={96} height={24} />
            ) : (
              <Text variant="heading" tone={tone}>
                {text}
              </Text>
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    paddingHorizontal: space.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    borderCurve: 'continuous',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm + 2 },
  divided: { borderTopWidth: hairline, borderTopColor: colors.border },
  label: { flex: 1 },
});
