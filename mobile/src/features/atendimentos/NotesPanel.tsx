import { router, type Href } from 'expo-router';
import type { ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, IconButton } from '@/components/Button';
import { RichTextView } from '@/components/RichText';
import { Footer, GroupedList, GroupTitle } from '@/components/Screen';
import { Text } from '@/components/Text';
import { usePerms } from '@/lib/auth';
import { date, splitDateTime } from '@/lib/format';
import { colors, hairline, space } from '@/theme';
import type { ConsultationDetail, ConsultationNote } from './types';
import type { ConsultationCommands } from './useConsultationCommands';

/** Registros por dia, do mais novo para o mais antigo, como vêm do servidor. */
function byDay(notes: ConsultationNote[]) {
  const days = new Map<string, ConsultationNote[]>();
  for (const note of notes) {
    const day = splitDateTime(note.occurredAt).date;
    days.set(day, [...(days.get(day) ?? []), note]);
  }
  return [...days].map(([day, data]) => ({ key: day, title: date(day), data }));
}

/** Linha do tempo do atendimento, com o resumo em cima e "Adicionar registro" embaixo. */
export function NotesPanel({
  consultation,
  commands,
  summary,
  onRefresh,
}: {
  consultation: ConsultationDetail;
  commands: ConsultationCommands;
  summary: ReactElement;
  onRefresh: () => Promise<unknown>;
}) {
  const perms = usePerms();
  const { id, notes } = consultation;
  return (
    <View style={styles.panel}>
      <GroupedList
        sections={byDay(notes)}
        header={summary}
        renderHeader={(day) => <GroupTitle title={day.title} />}
        renderItem={(note) => (
          <NoteItem
            note={note}
            busy={commands.busy}
            onEdit={
              note.permissions.canEdit && !perms.readOnly
                ? () => router.push(`/atendimentos/${id}/registros/${note.id}` as Href)
                : undefined
            }
            onDelete={
              // O atendimento precisa manter ao menos um registro.
              note.permissions.canDelete && !perms.readOnly && notes.length > 1
                ? () => void commands.removeNote(id, note)
                : undefined
            }
          />
        )}
        onRefresh={onRefresh}
        empty={<View />}
      />
      {!perms.readOnly && (
        <Footer>
          <Button
            title="Adicionar registro"
            icon="plus"
            size="lg"
            style={styles.fill}
            onPress={() => router.push(`/atendimentos/${id}/registros/novo` as Href)}
          />
        </Footer>
      )}
    </View>
  );
}

function NoteItem({
  note,
  busy,
  onEdit,
  onDelete,
}: {
  note: ConsultationNote;
  busy: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const { time } = splitDateTime(note.occurredAt);
  return (
    <View style={styles.note}>
      <View style={styles.top}>
        <Text variant="small" tone="muted" style={styles.fill}>
          {note.authorName ? `${time} · Por ${note.authorName}` : time}
        </Text>
        {onEdit && (
          <IconButton
            icon="edit"
            label="Editar registro"
            size={32}
            iconSize={16}
            color={colors.muted}
            disabled={busy}
            onPress={onEdit}
          />
        )}
        {onDelete && (
          <IconButton
            icon="trash-alt"
            label="Excluir registro"
            size={32}
            iconSize={16}
            color={colors.muted}
            disabled={busy}
            onPress={onDelete}
          />
        )}
      </View>
      <RichTextView html={note.contentHtml} selectable />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { flex: 1 },
  fill: { flex: 1 },
  note: {
    gap: space.xs,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.lg,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 32 },
});
