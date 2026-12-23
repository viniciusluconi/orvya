import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { Button } from '@/components/Button';
import { SearchField } from '@/components/Field';
import { GroupTitle } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { Tabs } from '@/components/Tabs';
import { space } from '@/theme';
import { assistantError } from './errors';
import { MentionRow, PickerMessage, useMentionSearch } from './PickerRows';
import { MENTIONS } from './RecordChip';
import type { Mention, MentionType } from './types';

const ALL = 'all';

/** Escolha de um registro para citar: todos os tipos juntos ou um de cada vez. */
export function MentionSheet({
  open,
  type,
  types,
  chosen,
  onChoose,
  onClose,
  onClosed,
}: {
  open: boolean;
  /** Tipo pedido pela habilidade: a folha abre filtrada nele. */
  type: MentionType | null;
  /** Tipos liberados para a pessoa. */
  types: MentionType[];
  chosen: Mention[];
  onChoose: (mention: Mention) => void;
  onClose: () => void;
  onClosed?: () => void;
}) {
  const [term, setTerm] = useState('');
  const [filter, setFilter] = useState(type);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setTerm('');
      setFilter(type);
    }
  }
  const { found, message, error, retry } = useMentionSearch(term, filter, chosen, open);
  const groups = types.filter((other) => found.some((mention) => mention.type === other));
  return (
    <Sheet open={open} onClose={onClose} onClosed={onClosed} title="Citar um item do Orvya" tall>
      <SearchField
        value={term}
        onSearch={setTerm}
        placeholder="Nome, número ou assunto"
        autoFocus
        style={styles.search}
      />
      <Tabs
        items={[
          { value: ALL, label: 'Tudo' },
          ...types.map((other) => ({ value: other as string, label: MENTIONS[other].plural })),
        ]}
        value={filter ?? ALL}
        onChange={(value) => setFilter(value === ALL ? null : (value as MentionType))}
      />
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        {groups.map((group) => [
          !filter && <GroupTitle key={group} title={MENTIONS[group].plural} />,
          ...found
            .filter((mention) => mention.type === group)
            .map((mention) => (
              <MentionRow
                key={`${mention.type}:${mention.id}`}
                mention={mention}
                onPress={() => {
                  onChoose(mention);
                  onClose();
                }}
              />
            )),
        ])}
        {!groups.length && <PickerMessage>{error ? assistantError(error) : message}</PickerMessage>}
        {!groups.length && error && (
          <Button title="Tentar novamente" variant="neutral" onPress={retry} style={styles.retry} />
        )}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  search: { marginHorizontal: space.lg, marginBottom: space.xs },
  retry: { alignSelf: 'center' },
});
