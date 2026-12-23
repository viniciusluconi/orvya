import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Icon } from '@/components/Icon';
import type { ListSection } from '@/components/Screen';
import { Text } from '@/components/Text';
import type { Activity } from '@/features/atividades/types';
import { haptics } from '@/lib/haptics';
import { colors, hairline, size, space } from '@/theme';
import { countLabel, type ActivityGroup } from './rules';

/** Grupos que abrem e fecham pelo título, no formato que o `GroupedList` recebe. */
export function useActivityGroups(groups: ActivityGroup[]) {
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
          style={[styles.heading, styles.toggle]}
        >
          <Text variant="heading" style={styles.title}>
            {label}
          </Text>
          <Icon name={open ? 'angle-up' : 'angle-down'} size={16} color={colors.muted} />
        </Pressable>
      );
    },
  };
}

/** Título de um grupo sem linhas: carregando ou vazio. */
export const GroupHeading = ({ title }: { title: string }) => (
  <View style={styles.heading}>
    <Text variant="heading" accessibilityRole="header" style={styles.title}>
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
    backgroundColor: colors.background,
  },
  toggle: { borderBottomWidth: hairline, borderBottomColor: colors.border },
  title: { flex: 1 },
  empty: { paddingHorizontal: space.lg, paddingBottom: space.lg },
});
