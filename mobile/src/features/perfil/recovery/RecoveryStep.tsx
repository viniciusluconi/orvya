import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { LineArt, type LineArtName } from '@/components/LineArt';
import { ScrollScreen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { colors, space } from '@/theme';

/** O desenho de cada etapa. */
const STEPS: LineArtName[] = ['email', 'code', 'password'];

/** Moldura das três telas, no arranjo da apresentação: o andamento, o desenho, o título e a explicação, centralizados. */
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
          {STEPS.map((item, index) => (
            <View key={item} style={[styles.segment, index < step && styles.reached]} />
          ))}
        </View>
      </View>
      <View style={styles.heading}>
        <LineArt name={STEPS[step - 1]} size={ART} />
        <Text variant="title" align="center" accessibilityRole="header">
          {title}
        </Text>
        <Text tone="muted" align="center">
          {description}
        </Text>
      </View>
      {children}
    </ScrollScreen>
  );
}

/** Trecho em destaque dentro da explicação (o e-mail da conta). */
export function Highlight({ children }: { children: string }) {
  return <Text variant="strong">{children}</Text>;
}

/** Pequeno, para o campo e o botão caberem acima do teclado. */
const ART = 96;

const styles = StyleSheet.create({
  content: { maxWidth: 440, padding: space.xl },
  progress: { gap: space.sm },
  segments: { flexDirection: 'row', gap: space.xs + 2 },
  segment: { flex: 1, height: 3, borderRadius: 2, backgroundColor: colors.neutral },
  reached: { backgroundColor: colors.link },
  heading: { alignItems: 'center', gap: space.sm },
});
