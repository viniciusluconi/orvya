import { formatCpfCnpj } from '@orvya/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { space } from '@/theme';
import { EditAction } from './cards';
import { editMatter, openContact } from './links';
import { partyGroups } from './rules';
import type { MatterDetail, MatterParty } from './types';

/** Quantas partes por qualificação aparecem antes de "Ver todas as partes". */
const PER_ROLE = 4;

/** Partes agrupadas pela qualificação, com o CPF ou CNPJ embaixo do nome. */
export function PartiesCard({ matter, canEdit }: { matter: MatterDetail; canEdit: boolean }) {
  const [showAll, setShowAll] = useState(false);
  const documentOf = usePartyDocuments(matter.parties);
  const groups = partyGroups(matter.parties);
  const truncated = groups.some((group) => group.parties.length > PER_ROLE);
  return (
    <Card
      title="Partes e envolvidos"
      action={
        canEdit && (
          <EditAction label="Editar partes e envolvidos" onPress={() => editMatter(matter.id, 'parties')} />
        )
      }
    >
      {groups.length ? (
        <View style={styles.groups}>
          {groups.map(({ role, parties }, index) => (
            // A mesma qualificação pode aparecer em mais de um polo.
            <View key={`${role}-${index}`} style={styles.group}>
              <Text variant="strong" accessibilityRole="header">
                {parties.length > PER_ROLE ? `${role} (${parties.length})` : role}
              </Text>
              {(showAll ? parties : parties.slice(0, PER_ROLE)).map((party) => (
                <Party key={party.id} party={party} document={documentOf(party.contactId)} />
              ))}
            </View>
          ))}
          {truncated && (
            <Button
              title={showAll ? 'Mostrar menos partes' : `Ver todas as partes (${matter.parties.length})`}
              variant="link"
              size="sm"
              style={styles.more}
              onPress={() => setShowAll(!showAll)}
            />
          )}
        </View>
      ) : (
        <EmptyState compact illustration="contacts" title="Nenhuma parte cadastrada" />
      )}
    </Card>
  );
}

function Party({ party, document }: { party: MatterParty; document: string }) {
  const client = party.isMainClient ? 'Cliente principal' : party.isClient ? 'Cliente' : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[party.contactName, client, document].filter(Boolean).join(', ')}
      hitSlop={{ top: 4, bottom: 4 }}
      onPress={() => openContact(party.contactId)}
      style={({ pressed }) => pressed && styles.pressed}
    >
      <View style={styles.name}>
        <Text tone="primary" style={styles.shrink}>
          {party.contactName}
        </Text>
        {client && <Badge tone={party.isMainClient ? 'primary' : 'neutral'}>{client}</Badge>}
      </View>
      {!!document && <Text tone="muted">{document}</Text>}
    </Pressable>
  );
}

interface ContactDocuments {
  id: string;
  documents: { cpf?: string | null; cnpj?: string | null } | null;
}

/** CPF ou CNPJ de todas as partes, numa consulta só. */
function usePartyDocuments(parties: MatterParty[]) {
  const ids = [...new Set(parties.map((party) => party.contactId))];
  const { data } = useQuery({
    queryKey: ['contacts', 'documents', ids],
    queryFn: ({ signal }) =>
      api.get<{ items: ContactDocuments[] }>('/contacts', { ids: ids.join(','), limit: 200 }, { signal }),
    enabled: ids.length > 0,
    staleTime: 60_000,
  });
  return (contactId: string) => {
    const documents = data?.items.find((contact) => contact.id === contactId)?.documents;
    return formatCpfCnpj(documents?.cpf || documents?.cnpj || '');
  };
}

const styles = StyleSheet.create({
  groups: { gap: space.xl },
  group: { gap: space.md },
  name: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.sm, rowGap: 2 },
  shrink: { flexShrink: 1 },
  pressed: { opacity: 0.6 },
  more: { alignSelf: 'flex-start', marginLeft: -space.sm },
});
