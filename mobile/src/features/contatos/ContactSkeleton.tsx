import { StyleSheet, View } from 'react-native';
import { Skeleton } from '@/components/Loading';
import { colors, hairline, size, space } from '@/theme';

/** A ficha enquanto carrega: as seções, quem é, os atalhos e as primeiras linhas do cadastro. */
export function ContactSkeleton() {
  return (
    <View accessible accessibilityLabel="Carregando" accessibilityState={{ busy: true }}>
      <View style={styles.tabs}>
        {[78, 104, 96].map((width) => (
          <Skeleton key={width} width={width} height={14} />
        ))}
      </View>
      <View style={styles.content}>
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
        {[36, 52, 44, 30, 48].map((width) => (
          <View key={width} style={styles.field}>
            <Skeleton width={88} height={12} />
            <Skeleton width={`${width}%`} height={14} />
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xxl,
    height: size.touch,
    paddingHorizontal: space.lg,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
  },
  content: {
    gap: space.xl,
    width: '100%',
    maxWidth: size.content,
    alignSelf: 'center',
    padding: space.lg,
  },
  identity: { flexDirection: 'row', gap: space.lg },
  texts: { flex: 1, gap: space.sm },
  actions: { flexDirection: 'row', justifyContent: 'space-around', paddingBottom: space.md },
  field: { gap: space.sm },
});
