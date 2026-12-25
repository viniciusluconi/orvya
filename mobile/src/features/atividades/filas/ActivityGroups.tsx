import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Chevron } from '@/components/Chevron';
import type { ListSection } from '@/components/Screen';
import { useBackdrop } from '@/components/Surface';
import { Text } from '@/components/Text';
import { haptics } from '@/lib/haptics';
import { size, space } from '@/theme';
import type { Activity } from '../types';
import { countLabel, type ActivityGroup } from './rules';

/** Grupos que abrem e fecham pelo título, no formato que o `GroupedList` recebe. */
export function useActivityGroups(groups: ActivityGroup[]) {
  const backdrop = { backgroundColor: useBackdrop() };
  /** Só o que a pessoa mudou; o resto segue o começo de cada grupo. */
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const isOpen = (group: ActivityGroup) => changed[group.key] ?? !group.collapsed;
  return {
    sections: groups.map((group) => ({
      key: group.key,
      title: group.title,
      data: isOpen(group) ? group.items : [],
    })),
    renderHeader: ({ key, title }: ListSection<Activity>) => {
      const group = groups.find((candidate) => candidate.key === key);
      if (!group?.items.length)
        return (
          <View>
            <GroupHeading title={title} />
            {!!group?.empty && (
              <Text tone="muted" style={styles.empty}>
                {group.empty}
              </Text>
            )}
          </View>
        );
      const open = isOpen(group);
      const label = `${title} (${countLabel(group)})`;
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ expanded: open }}
          onPress={() => {
            haptics.selection();
            setChanged((current) => ({ ...current, [key]: !open }));
          }}
          style={[styles.heading, backdrop]}
        >
          <Text variant="strong" style={styles.title}>
            {label}
          </Text>
          <Chevron open={open} />
        </Pressable>
      );
    },
  };
}

/** Título de um grupo sem linhas: carregando ou vazio. */
const GroupHeading = ({ title }: { title: string }) => (
  <View style={[styles.heading, { backgroundColor: useBackdrop() }]}>
    <Text variant="strong" accessibilityRole="header" style={styles.title}>
      {title}
    </Text>
  </View>
);

const styles = StyleSheet.create({
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: size.touch,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  title: { flex: 1 },
  empty: { paddingHorizontal: space.lg, paddingBottom: space.lg },
});
