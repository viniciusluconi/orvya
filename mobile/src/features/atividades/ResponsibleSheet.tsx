import { useState } from 'react';
import { SectionList, StyleSheet } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { SearchField } from '@/components/Field';
import { SkeletonRows } from '@/components/Loading';
import { OptionRow } from '@/components/Select';
import { Sheet } from '@/components/Sheet';
import { ErrorState } from '@/components/States';
import { Text } from '@/components/Text';
import { useMembers, useTeams } from '@/features/comum/lookups';
import { useMe } from '@/lib/auth';
import { plural } from '@/lib/format';
import { normalizeText } from '@/lib/text';
import { space } from '@/theme';

/** Quem responde pela atividade: uma pessoa ou uma equipe. */
export interface Responsible {
  id: string;
  kind: 'USER' | 'TEAM';
  name: string;
}

const SEARCH_FROM = 9;

/** Escolha do responsável entre as pessoas ativas e as equipes com membros. */
export function ResponsibleSheet({
  open,
  onClose,
  title,
  value,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  value: Pick<Responsible, 'id' | 'kind'> | null;
  onSelect: (responsible: Responsible) => void;
}) {
  const me = useMe();
  const members = useMembers();
  const teams = useTeams();
  const [term, setTerm] = useState('');
  const people = members.active.map((member) => ({
    id: member.userId,
    kind: 'USER' as const,
    name: member.name,
    label: member.userId === me.user.id ? `${member.name} (eu)` : member.name,
    detail: '',
  }));
  const groups = teams.all
    .filter((team) => team.memberIds.length > 0)
    .map((team) => ({
      id: team.id,
      kind: 'TEAM' as const,
      name: team.name,
      label: team.name,
      detail: plural(team.memberIds.length, 'membro', 'membros'),
    }));
  const wanted = normalizeText(term);
  const matching = <T extends { label: string }>(options: T[]) =>
    wanted ? options.filter((option) => normalizeText(option.label).includes(wanted)) : options;
  const sections = [
    { title: 'Usuários', data: matching(people) },
    { title: 'Equipes', data: matching(groups) },
  ].filter((section) => section.data.length > 0);
  const searchable = people.length + groups.length >= SEARCH_FROM;
  const { query } = members;

  return (
    <Sheet open={open} onClose={onClose} title={title} tall={searchable}>
      {searchable && (
        <SearchField value={term} onSearch={setTerm} placeholder="Pesquisar" style={styles.search} />
      )}
      <SectionList<(typeof sections)[number]['data'][number]>
        sections={sections}
        keyExtractor={(option) => option.id}
        keyboardShouldPersistTaps="handled"
        bounces={searchable}
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }) =>
          groups.length > 0 ? (
            <Text variant="smallStrong" tone="muted" accessibilityRole="header" style={styles.group}>
              {section.title}
            </Text>
          ) : null
        }
        renderItem={({ item }) => {
          const selected = value?.id === item.id && value.kind === item.kind;
          return (
            <OptionRow
              label={item.label}
              description={item.detail}
              selected={selected}
              leading={
                <Avatar
                  name={item.name}
                  me={item.id === me.user.id}
                  icon={item.kind === 'TEAM' ? 'users' : undefined}
                  size={32}
                />
              }
              onPress={() => {
                onClose();
                if (!selected) onSelect({ id: item.id, kind: item.kind, name: item.name });
              }}
            />
          );
        }}
        ListEmptyComponent={
          query.data === undefined ? (
            query.error ? (
              <ErrorState
                compact
                error={query.error}
                title="Não foi possível carregar os usuários."
                onRetry={() => void query.refetch()}
              />
            ) : (
              <SkeletonRows rows={4} avatar />
            )
          ) : (
            <Text tone="muted" align="center" style={styles.empty}>
              {wanted ? 'Nenhum resultado encontrado' : 'Nenhum usuário disponível'}
            </Text>
          )
        }
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  search: { marginHorizontal: space.lg, marginBottom: space.sm },
  group: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xs },
  empty: { padding: space.xxl },
});
