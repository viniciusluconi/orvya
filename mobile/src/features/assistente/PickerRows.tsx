import { useQuery } from '@tanstack/react-query';
import { Pressable, StyleSheet, View } from 'react-native';
import { Icon, type IconName } from '@/components/Icon';
import { Text } from '@/components/Text';
import { haptics } from '@/lib/haptics';
import { useDebounced } from '@/lib/useDebounced';
import { colors, hairline, size, space } from '@/theme';
import { searchMentions } from './api';
import { cleanNotice } from './cleanText';
import { isKnownType, MENTIONS, skillIcon } from './RecordChip';
import { DEEP } from './triggers';
import type { Mention, MentionType, Skill } from './types';

function PickerRow({
  icon,
  label,
  description,
  strong,
  selected,
  disabled,
  onPress,
}: {
  icon: IconName;
  label: string;
  description?: string | null;
  strong?: boolean;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={description ? `${label}, ${description}` : label}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [
        styles.row,
        pressed && { backgroundColor: colors.pressed },
        disabled && styles.disabled,
      ]}
    >
      <Icon name={icon} size={20} color={colors.muted} style={styles.icon} />
      <View style={styles.texts}>
        <Text variant={strong ? 'strong' : 'medium'} numberOfLines={2}>
          {label}
        </Text>
        {!!description && (
          <Text variant="small" tone="muted" numberOfLines={2}>
            {description}
          </Text>
        )}
      </View>
      {selected && <Icon name="check" size={20} color={colors.primary} strokeWidth={2} />}
    </Pressable>
  );
}

export const SkillRow = ({
  skill,
  disabled,
  onPress,
}: {
  skill: Skill;
  disabled?: boolean;
  onPress: () => void;
}) => (
  <PickerRow
    strong
    icon={skillIcon(skill.id)}
    label={skill.label}
    description={cleanNotice(skill.description)}
    disabled={disabled}
    onPress={onPress}
  />
);

export const DeepRow = ({ selected, onPress }: { selected: boolean; onPress: () => void }) => (
  <PickerRow strong icon="layer-group" {...DEEP} selected={selected} onPress={onPress} />
);

export const MentionRow = ({ mention, onPress }: { mention: Mention; onPress: () => void }) => (
  <PickerRow
    icon={MENTIONS[mention.type].icon}
    label={mention.label || MENTIONS[mention.type].label}
    description={mention.sublabel}
    onPress={onPress}
  />
);

export const PickerMessage = ({ children }: { children: string }) => (
  <Text tone="muted" style={styles.message}>
    {children}
  </Text>
);

/** Registros do escritório para citar, sem os que já estão na mensagem. */
export function useMentionSearch(
  query: string,
  type: MentionType | null,
  chosen: Mention[],
  enabled: boolean,
) {
  const wanted = query.trim();
  const settled = useDebounced(wanted, wanted ? 160 : 0);
  const search = useQuery({
    queryKey: ['captain', 'mentions', type, settled],
    queryFn: ({ signal }) => searchMentions(settled, type, signal),
    staleTime: 30_000,
    placeholderData: (previous) => previous,
    enabled,
  });
  const found = (search.data ?? []).filter(
    (mention) =>
      isKnownType(mention.type) &&
      !chosen.some((other) => other.type === mention.type && other.id === mention.id),
  );
  /** O que dizer quando não há o que mostrar. */
  const message = search.isPending
    ? 'Buscando…'
    : wanted
      ? `Nada encontrado com “${wanted}”${type ? ` em ${MENTIONS[type].plural.toLowerCase()}` : ''}.`
      : 'Digite para buscar no escritório.';
  return { found, message, error: search.error, retry: () => void search.refetch() };
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    minHeight: size.touch + 4,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm + 2,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
  },
  icon: { marginTop: 1 },
  texts: { flex: 1, gap: 2 },
  disabled: { opacity: 0.5 },
  message: { padding: space.lg },
});
