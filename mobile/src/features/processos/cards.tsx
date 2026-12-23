import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { IconButton } from '@/components/Button';
import { colors, hairline, size, space } from '@/theme';

/** Lápis no título de um cartão. */
export function EditAction({ label, onPress }: { label: string; onPress: () => void }) {
  return <IconButton icon="edit" label={label} color={colors.primary} onPress={onPress} />;
}

/** Linha dentro de um cartão encostado (`flush`): vai de ponta a ponta e abre o registro ao tocar. */
export function CardRow({
  onPress,
  accessibilityLabel,
  trailing,
  last,
  children,
}: {
  onPress?: () => void;
  accessibilityLabel?: string;
  trailing?: ReactNode;
  last?: boolean;
  children: ReactNode;
}) {
  return (
    <View style={[styles.row, !last && styles.divided]}>
      {/* O que vem depois do texto pode ser um botão: fica fora da área de abrir, para o VoiceOver alcançar os dois. */}
      <Pressable
        accessible
        accessibilityRole={onPress ? 'button' : undefined}
        accessibilityLabel={accessibilityLabel}
        disabled={!onPress}
        onPress={onPress}
        style={({ pressed }) => [styles.content, pressed && { opacity: 0.6 }]}
      >
        {children}
      </Pressable>
      {trailing}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginHorizontal: space.xl },
  divided: { borderBottomWidth: hairline, borderBottomColor: colors.border },
  content: {
    flex: 1,
    justifyContent: 'center',
    gap: 2,
    minHeight: size.touch,
    paddingVertical: space.sm + 2,
  },
});
