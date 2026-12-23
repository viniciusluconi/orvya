import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Button } from '@/components/Button';
import { TextField } from '@/components/Field';
import { Sheet } from '@/components/Sheet';
import { space } from '@/theme';
import { MAX_TITLE } from './chatActions';
import type { Chat } from './types';

/** Nome novo de uma conversa. Vazia (`chat`), a folha está fechada. */
export function RenameSheet({
  chat,
  onClose,
  onSave,
}: {
  chat: Chat | null;
  onClose: () => void;
  onSave: (chat: Chat, title: string) => void;
}) {
  const [title, setTitle] = useState('');
  const [editing, setEditing] = useState<Chat | null>(null);
  if (chat !== editing) {
    setEditing(chat);
    if (chat) setTitle(chat.title);
  }
  const save = () => {
    if (chat) onSave(chat, title);
    onClose();
  };
  return (
    <Sheet
      open={!!chat}
      onClose={onClose}
      title="Renomear conversa"
      footer={<Button title="Salvar" size="lg" style={styles.button} onPress={save} />}
    >
      <TextField
        label="Nome da conversa"
        value={title}
        onChangeText={setTitle}
        maxLength={MAX_TITLE}
        autoFocus
        selectTextOnFocus
        returnKeyType="done"
        onSubmitEditing={save}
        style={styles.field}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({ button: { flex: 1 }, field: { paddingHorizontal: space.lg } });
