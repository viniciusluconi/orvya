import { StyleSheet, View } from 'react-native';
import { Skeleton, SkeletonCards } from '@/components/Loading';
import { size, space } from '@/theme';

/** A ficha enquanto carrega: as seções, quem é, os atalhos e os primeiros blocos do cadastro. */
export function ContactSkeleton() {
  return (
    <View accessible accessibilityLabel="Carregando" accessibilityState={{ busy: true }}>
      <View style={styles.tabs}>
        <Skeleton height={size.touch} round />
      </View>
      <View style={styles.content}>
        <View style={styles.header}>
          <View style={styles.identity}>
            <Skeleton width={56} height={56} round />
            <View style={styles.texts}>
              <Skeleton width="74%" height={22} />
              <Skeleton width="48%" height={14} />
              <Skeleton width="62%" height={12} />
            </View>
          </View>
          <View style={styles.actions}>
            {[0, 1, 2, 3].map((index) => (
              <Skeleton key={index} width={size.touch + 4} height={size.touch + 4} round />
            ))}
          </View>
        </View>
        <SkeletonCards />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // No lugar das abas presas no alto.
  tabs: { paddingHorizontal: space.lg, paddingTop: space.xs, paddingBottom: space.sm },
  content: {
    gap: space.lg,
    width: '100%',
    maxWidth: size.content,
    alignSelf: 'center',
    padding: space.lg,
  },
  header: { gap: space.xl },
  identity: { flexDirection: 'row', gap: space.lg },
  texts: { flex: 1, gap: space.sm },
  actions: { flexDirection: 'row', justifyContent: 'space-around', paddingBottom: space.xl },
});
