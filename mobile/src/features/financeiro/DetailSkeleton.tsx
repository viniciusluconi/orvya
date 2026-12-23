import { StyleSheet, View } from 'react-native';
import { Skeleton, SkeletonCards } from '@/components/Loading';
import { size, space } from '@/theme';

/** Lançamento ou fatura em carregamento: nome, valor, situação e os cartões. */
export function DetailSkeleton() {
  return (
    <View style={styles.page}>
      <View style={styles.hero}>
        <Skeleton width="68%" height={24} />
        <Skeleton width="42%" height={26} />
        <Skeleton width="54%" height={18} />
      </View>
      <SkeletonCards cards={3} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    gap: space.lg,
    width: '100%',
    maxWidth: size.content,
    alignSelf: 'center',
    padding: space.lg,
  },
  hero: { gap: space.sm },
});
