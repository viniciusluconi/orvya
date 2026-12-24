import { useQuery } from '@tanstack/react-query';
import { router, Stack } from 'expo-router';
import { HeaderIcons } from '@/components/Header';
import { SkeletonRows } from '@/components/Loading';
import { RowMeta, RowText, RowTitle } from '@/components/Row';
import { ScrollScreen } from '@/components/Screen';
import { EmptyState, QueryView } from '@/components/States';
import { Block } from '@/components/Surface';
import { Text } from '@/components/Text';
import { usePerms } from '@/lib/auth';
import { plural } from '@/lib/format';
import { useRefetchOnFocus } from '@/lib/lists';
import { ActionRow } from '../ActionRow';
import { adminOnly } from '../adminOnly';
import { teamsQuery, type OfficeTeam } from './teams';
import { useTeamRemoval } from './useTeamRemoval';

const TITLE = 'Equipes';
const addTeam = () => router.push('/configuracoes/equipes/nova');

function Teams() {
  const perms = usePerms();
  const teams = useQuery(teamsQuery);
  useRefetchOnFocus(teams);
  const { remove } = useTeamRemoval();
  return (
    <>
      <Stack.Screen
        options={{
          title: TITLE,
          headerRight: () => (
            <HeaderIcons
              items={[{ icon: 'plus', label: 'Adicionar equipe', hidden: perms.readOnly, onPress: addTeam }]}
            />
          ),
        }}
      />
      <ScrollScreen grouped onRefresh={teams.refetch}>
        <QueryView
          query={teams}
          loading={
            <Block>
              <SkeletonRows />
            </Block>
          }
          isEmpty={(items) => items.length === 0}
          empty={
            <EmptyState
              illustration="team"
              title="Nenhuma equipe cadastrada"
              description="Use equipes para restringir o acesso aos processos."
              action={perms.readOnly ? undefined : { label: 'Adicionar equipe', onPress: addTeam }}
            />
          }
        >
          {(items) => (
            <Block>
              {items.map((team, index) => (
                <TeamRow
                  key={team.id}
                  team={team}
                  last={index === items.length - 1}
                  onRemove={perms.readOnly ? undefined : () => void remove(team)}
                />
              ))}
            </Block>
          )}
        </QueryView>
      </ScrollScreen>
    </>
  );
}

function TeamRow({ team, last, onRemove }: { team: OfficeTeam; last: boolean; onRemove?: () => void }) {
  const names = team.members.map((member) => member.name).join(', ');
  const count = plural(team.members.length, 'pessoa', 'pessoas');
  return (
    <ActionRow
      actions={
        onRemove
          ? [
              {
                label: 'Excluir equipe',
                short: 'Excluir',
                icon: 'trash-alt',
                danger: true,
                onPress: onRemove,
              },
            ]
          : []
      }
      last={last}
      onPress={onRemove && (() => router.push(`/configuracoes/equipes/${team.id}`))}
      accessibilityLabel={[team.name, count, names].filter(Boolean).join(', ')}
    >
      {onRemove ? <RowTitle lines={2}>{team.name}</RowTitle> : <Text variant="strong">{team.name}</Text>}
      {!!names && (
        <RowText muted lines={onRemove ? 2 : 0}>
          {names}
        </RowText>
      )}
      <RowMeta icon="users">{count}</RowMeta>
    </ActionRow>
  );
}

export const TeamsScreen = adminOnly(TITLE, Teams);
