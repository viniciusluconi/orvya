import { router, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Row, RowText } from '@/components/Row';
import { ListHeader, PagedList } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { useAddMenu } from '@/features/comum/addActions';
import type { RecordRef } from '@/features/comum/context';
import { api } from '@/lib/api';
import { date } from '@/lib/format';
import { useCursorList, useRefetchOnFocus } from '@/lib/lists';
import { space } from '@/theme';
import type { ConsultationStatus } from './types';

/** Item de GET /contacts/{id}/related/consultations. */
interface ContactConsultation {
  id: string;
  subject: string;
  status: ConsultationStatus;
  responsibleName: string | null;
  lastNoteAt: string | null;
  createdAt: string;
}

/** Atendimentos de um contato, com "Adicionar atendimento". Ocupa a área que recebe e rola sozinho. */
export function ContactConsultationsPanel({ contact }: { contact: RecordRef }) {
  const add = useAddMenu(['CONSULTATION'], { contact });
  const list = useCursorList<ContactConsultation>({
    queryKey: ['contacts', contact.id, 'consultations'],
    // A API manda todos de uma vez: uma página só, com os mesmos estados das outras listas.
    fetchPage: async (_cursor, signal) => ({
      items: await api.get<ContactConsultation[]>(
        `/contacts/${contact.id}/related/consultations`,
        undefined,
        { signal },
      ),
      nextCursor: null,
    }),
    keepPrevious: false,
  });
  useRefetchOnFocus(list.query);
  return (
    <PagedList
      list={list}
      header={
        add.available ? (
          <ListHeader>
            <Button
              title="Adicionar atendimento"
              icon="plus"
              variant="neutral"
              {...add.button}
              style={styles.add}
            />
          </ListHeader>
        ) : undefined
      }
      renderItem={(item) => <ContactConsultationRow item={item} />}
      empty={<EmptyState illustration="consultations" title="Nenhum atendimento encontrado" />}
    />
  );
}

function ContactConsultationRow({ item }: { item: ContactConsultation }) {
  const active = item.status === 'ACTIVE';
  const status = active ? 'Ativo' : 'Encerrado';
  const last = `Último registro em ${date(item.lastNoteAt ?? item.createdAt)}`;
  const responsible = item.responsibleName ? `Responsável: ${item.responsibleName}` : null;
  return (
    <Row
      onPress={() => router.push(`/atendimentos/${item.id}` as Href)}
      accessibilityLabel={[item.subject, last, responsible, status].filter(Boolean).join(', ')}
    >
      <View style={styles.top}>
        <Text variant="strong" numberOfLines={2} style={styles.subject}>
          {item.subject}
        </Text>
        <Badge tone={active ? 'success' : 'neutral'}>{status}</Badge>
      </View>
      {/* Embaixo da situação, e não ao lado: numa tela estreita, a data seria cortada. */}
      <RowText muted lines={2}>
        {last}
      </RowText>
      {!!responsible && (
        <RowText muted lines={2}>
          {responsible}
        </RowText>
      )}
    </Row>
  );
}

const styles = StyleSheet.create({
  // Sem o botão em cima, o bloco da lista encostaria nas abas da ficha.
  add: { alignSelf: 'flex-end' },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  subject: { flex: 1 },
});
