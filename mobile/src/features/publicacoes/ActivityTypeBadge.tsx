import type { ActivityType } from '@orvya/shared';
import { StyleSheet, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { TYPE_ICON } from '@/features/atividades/rules';
import { activityColors, alpha } from '@/theme';

/** Lado do círculo. */
export const BADGE = 28;

/** Ícone do tipo da atividade num círculo da cor dele. O nome do tipo aparece no texto ao lado. */
export function ActivityTypeBadge({ type }: { type: ActivityType }) {
  const color = activityColors[type];
  return (
    <View style={[styles.badge, { backgroundColor: alpha(color, 0.12) }]}>
      <Icon name={TYPE_ICON[type]} size="small" color={color} />
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    width: BADGE,
    height: BADGE,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: BADGE / 2,
  },
});
