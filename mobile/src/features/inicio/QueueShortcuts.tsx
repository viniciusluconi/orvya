import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { GlassPressable } from '@/components/Glass';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import type { TaskList } from '@/features/atividades/types';
import { size, space } from '@/theme';

/** Atalhos das filas da equipe: o que está sem responsável ou, com tudo distribuído, o que está em aberto. */
export function QueueShortcuts({ queues }: { queues: TaskList[] }) {
  if (!queues.length) return null;
  return (
    <View style={styles.queues}>
      {queues.map((queue) => {
        const waiting = queue.unassignedCount > 0;
        const count = waiting ? `${queue.unassignedCount} sem responsável` : `${queue.openCount} em aberto`;
        return (
          <GlassPressable
            key={queue.id}
            height={size.touch}
            accessibilityRole="button"
            accessibilityLabel={`Fila ${queue.name}, ${count}`}
            onPress={() => router.push({ pathname: '/filas/[id]', params: { id: queue.id } })}
            style={styles.queue}
            contentStyle={styles.content}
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
          </GlassPressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  queues: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  queue: { maxWidth: '100%' },
  content: { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm },
  name: { flexShrink: 1 },
  badge: { alignSelf: 'center' },
});
