import { useQuery } from '@tanstack/react-query';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { ACCESS_PROFILE_LABEL } from '@orvya/shared';
import { Avatar } from '@/components/Avatar';
import { Badge } from '@/components/Badge';
import { Card } from '@/components/Card';
import { HeaderIcons } from '@/components/Header';
import { Icon } from '@/components/Icon';
import { SkeletonCards } from '@/components/Loading';
import { MenuGroup, MenuRow } from '@/components/Row';
import { ScrollScreen } from '@/components/Screen';
import { QueryView } from '@/components/States';
import { Text } from '@/components/Text';
import { usePerms } from '@/lib/auth';
import { useRefetchOnFocus } from '@/lib/lists';
import { goBack } from '@/lib/navigation';
import { colors, space } from '@/theme';
import { adminOnly } from '../adminOnly';
import { byId } from '../records';
import { inviteNote, MEMBER_STATUS, membersQuery, type OfficeMember } from './members';
import { ProfilePanel } from './ProfilePanel';
import { useMemberActions } from './useMemberActions';

const TITLE = 'Usuário';

/** Um usuário: situação, perfil e acessos, com as ações que a lista só mostra por gesto. */
function MemberDetails() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const perms = usePerms();
  const member = useQuery({ ...membersQuery, select: byId<OfficeMember>(id) });
  useRefetchOnFocus(member);
  const { busy, actionsOf } = useMemberActions();
  return (
    <>
      <Stack.Screen
        options={{
          title: TITLE,
          headerRight: () =>
            member.data && !perms.readOnly ? (
              <HeaderIcons
                items={[
                  {
                    icon: 'edit',
                    label: 'Editar',
                    onPress: () => router.push(`/configuracoes/usuarios/${id}/editar`),
                  },
                ]}
              />
            ) : null,
        }}
      />
      <ScrollScreen grouped onRefresh={member.refetch}>
        <QueryView query={member} loading={<SkeletonCards cards={2} />}>
          {(data) => {
            const actions = perms.readOnly ? [] : actionsOf(data, goBack);
            return (
              <>
                <Identity member={data} />
                <Access member={data} />
                {actions.length > 0 && (
                  <MenuGroup>
                    {actions.map((action, index) => (
                      <MenuRow
                        key={action.label}
                        icon={action.icon}
                        label={action.label}
                        danger={action.danger}
                        disabled={busy}
                        hideArrow
                        last={index === actions.length - 1}
                        onPress={action.onPress}
                      />
                    ))}
                  </MenuGroup>
                )}
                <ProfilePanel profile={data.profile} />
              </>
            );
          }}
        </QueryView>
      </ScrollScreen>
    </>
  );
}

function Identity({ member }: { member: OfficeMember }) {
  const status = MEMBER_STATUS[member.status];
  const note = inviteNote(member);
  return (
    <View
      style={styles.identity}
      accessible
      accessibilityRole="header"
      accessibilityLabel={[member.name, member.isMe && 'você', member.email, status.label, note]
        .filter(Boolean)
        .join(', ')}
    >
      <Avatar name={member.name} size={56} tone="soft" />
      <View style={styles.identityText}>
        <Text variant="title">
          {member.name}
          {member.isMe && <Text tone="muted"> (você)</Text>}
        </Text>
        {member.email !== member.name && (
          <Text tone="muted" selectable>
            {member.email}
          </Text>
        )}
        <View style={styles.status}>
          <Badge tone={status.tone}>{status.label}</Badge>
          {note && (
            <Text variant="small" tone="muted">
              {note}
            </Text>
          )}
        </View>
      </View>
    </View>
  );
}

/** O perfil e, embaixo, o que a pessoa tem além dele. */
function Access({ member }: { member: OfficeMember }) {
  const extras = [
    member.isAdmin && 'Administrador do escritório',
    member.canAccessFinancial && 'Acesso ao módulo financeiro',
    // O módulo financeiro inclui os honorários.
    (member.canAccessHonoraries || member.canAccessFinancial) && 'Acesso aos honorários',
  ].filter((label) => label !== false);
  return (
    <Card title="Perfil de acesso" icon="lock">
      <View style={styles.access}>
        <Text variant="input">{ACCESS_PROFILE_LABEL[member.profile]}</Text>
        {extras.map((label) => (
          <View key={label} style={styles.extra}>
            <Icon name="check-circle" size="small" color={colors.success} />
            <Text style={styles.extraText}>{label}</Text>
          </View>
        ))}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  identity: { flexDirection: 'row', gap: space.lg },
  identityText: { flex: 1, gap: 2 },
  status: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.sm,
    marginTop: space.xs,
  },
  access: { gap: space.sm },
  extra: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  extraText: { flex: 1 },
});

export const MemberScreen = adminOnly(TITLE, MemberDetails);
