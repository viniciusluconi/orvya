import { StyleSheet, View } from 'react-native';
import { tagColors } from '@/theme';

export const tagLook = (color: string) => tagColors[color] ?? tagColors.gray;

/** Bolinha da cor da etiqueta, sempre ao lado do nome. */
export function TagDot({ color }: { color: string }) {
  return <View style={[styles.dot, { backgroundColor: tagLook(color).background }]} />;
}

const styles = StyleSheet.create({
  dot: { width: 8, height: 8, borderRadius: 4 },
});
