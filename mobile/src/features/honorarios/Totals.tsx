import { StyleSheet, View } from 'react-native';
import { Skeleton } from '@/components/Loading';
import { Block, RowLine } from '@/components/Surface';
import { Text, type TextTone } from '@/components/Text';
import { money } from '@/lib/format';
import { space } from '@/theme';

export interface Total {
  label: string;
  /** Decimal da API; sem valor, "—". */
  value: string | null | undefined;
  tone?: TextTone;
}

/** Totais num bloco só, um por linha: os rótulos do web são longos e não caberiam lado a lado no celular. */
export function Totals({ items, loading }: { items: Total[]; loading?: boolean }) {
  return (
    <Block>
      {items.map(({ label, value, tone }, index) => {
        const text = value === null || value === undefined ? '—' : money(value);
        return (
          <View
            key={label}
            accessible
            accessibilityLabel={loading ? `${label}: carregando` : `${label}: ${text}`}
            style={styles.row}
          >
            <Text tone="muted" style={styles.label}>
              {label}
            </Text>
            {loading ? (
              <Skeleton width={96} height={24} />
            ) : (
              <Text variant="heading" tone={tone}>
                {text}
              </Text>
            )}
            {index < items.length - 1 && <RowLine end={space.lg} />}
          </View>
        );
      })}
    </Block>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  label: { flex: 1 },
});
