import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { ScrollScreen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { colors, space } from '@/theme';

const STEPS = [1, 2, 3];

/** Moldura das três telas: o andamento, o título e a explicação, na coluna estreita do web. */
export function RecoveryStep({
  step,
  title,
  description,
  children,
}: {
  step: number;
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  return (
    <ScrollScreen gap={space.xxl} contentStyle={styles.content}>
      <View accessible accessibilityLabel={`Etapa ${step} de ${STEPS.length}`} style={styles.progress}>
        <Text variant="small" tone="muted">{`Etapa ${step} de ${STEPS.length}`}</Text>
        <View style={styles.segments}>
          {STEPS.map((item) => (
            <View key={item} style={[styles.segment, item <= step && styles.reached]} />
          ))}
        </View>
      </View>
      <View style={styles.heading}>
        <Text variant="section" accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        <Text tone="muted">{description}</Text>
      </View>
      {children}
    </ScrollScreen>
  );
}

/** Trecho em destaque dentro da explicação (o e-mail da conta). */
export function Highlight({ children }: { children: string }) {
  return <Text variant="strong">{children}</Text>;
}

const styles = StyleSheet.create({
  content: { maxWidth: 440, padding: space.xl },
  progress: { gap: space.sm },
  segments: { flexDirection: 'row', gap: space.xs + 2 },
  segment: { flex: 1, height: 3, borderRadius: 2, backgroundColor: colors.neutral },
  reached: { backgroundColor: colors.primary },
  heading: { gap: space.sm },
  title: { fontSize: 24, lineHeight: 32 },
});
