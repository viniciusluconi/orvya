import { StyleSheet, View } from 'react-native';
import { ACCESS_PROFILE_LABEL, type AccessProfile } from '@orvya/shared';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, fonts, radius, space } from '@/theme';
import { PROFILE_INFO } from './profiles';

/** Quadro cinza que explica um perfil de acesso, igual ao do web ao lado da escolha. */
export function ProfilePanel({ profile }: { profile: AccessProfile }) {
  const info = PROFILE_INFO[profile];
  return (
    <View style={styles.panel}>
      <Text>
        <Text style={styles.name}>{ACCESS_PROFILE_LABEL[profile]}</Text>
        {` — ${info.usage}`}
      </Text>
      <View>
        <Text tone="muted">Nível de permissões</Text>
        <Text>{info.level}</Text>
      </View>
      <Rules title="Este perfil pode" items={info.can} allowed />
      <Rules title="Este perfil não pode" items={info.cannot} />
    </View>
  );
}

function Rules({ title, items, allowed }: { title: string; items: string[]; allowed?: boolean }) {
  if (!items.length) return null;
  return (
    <View style={styles.rules}>
      <Text tone="muted">{title}</Text>
      {items.map((item) => (
        <View key={item} style={styles.rule}>
          <Icon
            name={allowed ? 'check' : 'times'}
            size={14}
            color={allowed ? colors.primary : colors.danger}
            style={styles.mark}
          />
          <Text style={styles.text}>{item}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.control,
    backgroundColor: colors.neutral,
  },
  name: { fontFamily: fonts.semibold },
  rules: { gap: space.xs },
  rule: { flexDirection: 'row', gap: space.sm },
  mark: { marginTop: 3 },
  text: { flex: 1 },
});
