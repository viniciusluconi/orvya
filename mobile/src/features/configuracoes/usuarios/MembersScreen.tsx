import { useQuery } from '@tanstack/react-query';
import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ACCESS_PROFILE_LABEL } from '@orvya/shared';
import { Avatar } from '@/components/Avatar';
import { Badge } from '@/components/Badge';
import { Checkbox } from '@/components/Field';
import { HeaderIcons } from '@/components/Header';
import { SkeletonRows } from '@/components/Loading';
import { RowText } from '@/components/Row';
import { ScrollScreen } from '@/components/Screen';
import { useLocalSearch } from '@/components/Select';
import { Banner, EmptyState, QueryView } from '@/components/States';
import { Block } from '@/components/Surface';
import { Text } from '@/components/Text';
import { SearchToolbar } from '@/components/Toolbar';
import { usePerms } from '@/lib/auth';
import { errorMessage } from '@/lib/errors';
import { useRefetchOnFocus } from '@/lib/lists';
import { space } from '@/theme';
import { ActionRow, type RowAction } from '../ActionRow';
import { adminOnly } from '../adminOnly';
import {
  extraAccess,
  inviteNote,
  MEMBER_STATUS,
  membersQuery,
  noSeatsText,
  seatsQuery,
  type OfficeMember,
} from './members';
import { useMemberActions } from './useMemberActions';

const TITLE = 'Usuários e acessos';
const NONE: OfficeMember[] = [];
const searchText = (member: OfficeMember) => `${member.name} ${member.email}`;

/** Quem usa o escritório: pesquisa, vagas em uso, convite e as ações de cada pessoa. */
function Members() {
  const perms = usePerms();
  const members = useQuery(membersQuery);
  const seats = useQuery(seatsQuery);
  useRefetchOnFocus(members);
  useRefetchOnFocus(seats);
  const { actionsOf } = useMemberActions();
  const [term, setTerm] = useState('');
  const [activeOnly, setActiveOnly] = useState(false);
  const found = useLocalSearch(members.data ?? NONE, term, searchText);
  const visible = activeOnly ? found.filter((member) => member.status === 'ACTIVE') : found;
  const full = seats.data?.available === 0;
  return (
    <>
      <Stack.Screen
        options={{
          title: TITLE,
          headerRight: () => (
            <HeaderIcons
              items={[
                {
                  icon: 'plus',
                  label: 'Adicionar usuário',
                  hidden: perms.readOnly || !seats.data || full,
                  onPress: () => router.push('/configuracoes/usuarios/novo'),
                },
              ]}
            />
          ),
        }}
      />
      <ScrollScreen
        grouped
        gap={space.md}
        onRefresh={() => Promise.all([members.refetch(), seats.refetch()])}
      >
        <SearchToolbar term={term} onSearch={setTerm} searchLabel="Pesquisar usuários" />
        <View style={styles.bar}>
          <View style={styles.activeOnly}>
            <Checkbox label="Apenas ativos" checked={activeOnly} onChange={setActiveOnly} />
          </View>
          {seats.data && (
            <Text tone="muted">
              {`${seats.data.used} de ${seats.data.max} ${seats.data.max === 1 ? 'usuário' : 'usuários'}`}
            </Text>
          )}
        </View>
        {seats.data && full && !perms.readOnly && <Banner>{noSeatsText(seats.data)}</Banner>}
        {seats.error && !seats.data && !members.error && (
          <Banner
            tone="warning"
            title="Não foi possível consultar as vagas"
            action={{
              label: 'Tentar novamente',
              loading: seats.isFetching,
              onPress: () => void seats.refetch(),
            }}
          >
            {errorMessage(seats.error)}
          </Banner>
        )}
        <QueryView
          query={members}
          loading={
            <Block>
              <SkeletonRows avatar />
            </Block>
          }
        >
          {() =>
            visible.length ? (
              <Block>
                {visible.map((member, index) => (
                  <MemberRow
                    key={member.id}
                    member={member}
                    actions={perms.readOnly ? [] : actionsOf(member)}
                    last={index === visible.length - 1}
                  />
                ))}
              </Block>
            ) : (
              <EmptyState illustration="filter" title="Nenhum usuário encontrado" />
            )
          }
        </QueryView>
      </ScrollScreen>
    </>
  );
}

function MemberRow({ member, actions, last }: { member: OfficeMember; actions: RowAction[]; last: boolean }) {
  const status = MEMBER_STATUS[member.status];
  const note = inviteNote(member);
  const profile = ACCESS_PROFILE_LABEL[member.profile];
  const extras = extraAccess(member).join(' · ');
  return (
    <ActionRow
      actions={actions}
      last={last}
      leading={<Avatar name={member.name} size={40} />}
      onPress={() => router.push(`/configuracoes/usuarios/${member.id}`)}
      accessibilityLabel={[
        member.isMe ? `${member.name} (você)` : member.name,
        member.email,
        profile,
        extras,
        status.label,
        note,
      ]
        .filter(Boolean)
        .join(', ')}
    >
      <View style={styles.title}>
        <Text variant="strong" tone="primary" numberOfLines={2} style={styles.name}>
          {member.name}
          {member.isMe && <Text tone="muted"> (você)</Text>}
        </Text>
        <Badge tone={status.tone} style={styles.badge}>
          {status.label}
        </Badge>
      </View>
      {member.email !== member.name && <RowText muted>{member.email}</RowText>}
      <RowText>{profile}</RowText>
      {!!extras && <RowText muted>{extras}</RowText>}
      {note && (
        <Text variant="small" tone="muted">
          {note}
        </Text>
      )}
    </ActionRow>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: space.md,
    rowGap: space.sm,
  },
  activeOnly: { flexGrow: 1, flexBasis: 150 },
  title: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  name: { flex: 1, minWidth: 0 },
  badge: { flexShrink: 0 },
});

export const MembersScreen = adminOnly(TITLE, Members);
