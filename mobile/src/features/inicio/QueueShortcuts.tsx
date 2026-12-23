import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import type { TaskList } from '@/features/atividades/types';
import { colors, radius, size, space } from '@/theme';

/** Atalhos das filas da equipe: o que está sem responsável ou, com tudo distribuído, o que está em aberto. */
export function QueueShortcuts({ queues }: { queues: TaskList[] }) {
  if (!queues.length) return null;
  return (
    <View style={styles.queues}>
      {queues.map((queue) => {
        const waiting = queue.unassignedCount > 0;
        const count = waiting ? `${queue.unassignedCount} sem responsável` : `${queue.openCount} em aberto`;
        return (
          <Pressable
            key={queue.id}
            accessibilityRole="button"
            accessibilityLabel={`Fila ${queue.name}, ${count}`}
            onPress={() => router.push({ pathname: '/filas/[id]', params: { id: queue.id } })}
            style={({ pressed }) => [styles.queue, pressed && { backgroundColor: colors.pressed }]}
          >
            <Icon name="users" size={16} />
            <Text variant="medium" numberOfLines={1} style={styles.name}>
              {queue.name}
            </Text>
            {waiting ? (
              <Badge tone="warning" style={styles.badge}>
                {count}
              </Badge>
            ) : (
              <Text tone="muted">{count}</Text>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  queues: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  queue: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: size.touch,
    maxWidth: '100%',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.control,
  },
  name: { flexShrink: 1 },
  badge: { alignSelf: 'center' },
});
