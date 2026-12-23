import { useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';
import type { DocumentKind } from '@orvya/shared';
import { Button } from '@/components/Button';
import { SearchField } from '@/components/Field';
import { Icon } from '@/components/Icon';
import { Loading } from '@/components/Loading';
import { Sheet } from '@/components/Sheet';
import { EmptyState, ErrorState } from '@/components/States';
import { Text } from '@/components/Text';
import { bytes } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import { colors, hairline, size, space } from '@/theme';
import { DocumentIcon } from './DocumentRow';
import { useDocumentList } from './queries';
import { documentFileName } from './rules';
import type { DocumentItem } from './types';

export interface PickedDocument {
  id: string;
  kind: DocumentKind;
  description: string;
  fileName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
}

/** O servidor liga até 50 documentos por vez. */
const MAX_PICKED = 50;

interface DocumentPickerProps {
  open: boolean;
  onClose: () => void;
  onPick: (documents: PickedDocument[]) => void;
  /** Já ligados: aparecem marcados e não podem ser escolhidos de novo. */
  excludeIds?: string[];
  multiple?: boolean;
}

/** "Documentos do Orvya": escolhe documentos já guardados, sem enviar de novo. */
export function DocumentPicker({ open, onClose, ...props }: DocumentPickerProps) {
  const [opening, setOpening] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  // Cada abertura começa sem pesquisa e sem escolhas.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOpening((current) => current + 1);
  }
  return <PickerSheet key={opening} open={open} onClose={onClose} {...props} />;
}

function PickerSheet({ open, onClose, onPick, excludeIds = [], multiple = true }: DocumentPickerProps) {
  const [term, setTerm] = useState('');
  // As escolhas atravessam as pesquisas: por isso o documento inteiro, e não só o código.
  const [picked, setPicked] = useState<PickedDocument[]>([]);
  const list = useDocumentList({ q: term }, open);
  const full = picked.length >= MAX_PICKED;

  const finish = (documents: PickedDocument[]) => {
    onPick(documents);
    onClose();
  };
  const toggle = (document: DocumentItem) => {
    haptics.selection();
    if (!multiple) {
      finish([document]);
      return;
    }
    setPicked((current) =>
      current.some((item) => item.id === document.id)
        ? current.filter((item) => item.id !== document.id)
        : [...current, document],
    );
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Documentos do Orvya"
      description={full ? `Escolha até ${MAX_PICKED} documentos por vez.` : undefined}
      tall
      footer={
        multiple && (
          <Button
            title={picked.length ? `Adicionar selecionados (${picked.length})` : 'Adicionar selecionados'}
            size="lg"
            style={styles.fill}
            disabled={!picked.length}
            onPress={() => finish(picked)}
          />
        )
      }
    >
      <SearchField
        value={term}
        onSearch={setTerm}
        placeholder="Descrição ou nome do arquivo"
        style={styles.search}
      />
      <FlatList
        data={list.items}
        keyExtractor={(document) => document.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={styles.list}
        onEndReached={list.loadMore}
        onEndReachedThreshold={0.6}
        renderItem={({ item }) => {
          const attached = excludeIds.includes(item.id);
          const checked = attached || picked.some((document) => document.id === item.id);
          return (
            <PickerRow
              document={item}
              attached={attached}
              checked={checked}
              single={!multiple}
              disabled={attached || (full && !checked)}
              onPress={() => toggle(item)}
            />
          );
        }}
        ListEmptyComponent={
          list.query.data ? (
            <EmptyState
              compact
              illustration={term ? 'search' : 'documents'}
              title="Nenhum documento encontrado"
              description={term ? 'Tente outra descrição ou outro nome de arquivo.' : undefined}
            />
          ) : list.query.error ? (
            <ErrorState compact error={list.query.error} onRetry={() => void list.query.refetch()} />
          ) : (
            <Loading label="Buscando documentos…" />
          )
        }
        ListFooterComponent={
          list.query.isFetchingNextPage ? (
            <ActivityIndicator color={colors.muted} style={styles.more} />
          ) : undefined
        }
      />
    </Sheet>
  );
}

function PickerRow({
  document,
  attached,
  checked,
  single,
  disabled,
  onPress,
}: {
  document: DocumentItem;
  attached: boolean;
  checked: boolean;
  /** Uma escolha só: o toque já devolve o documento. */
  single: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  // "Já anexado" vem antes: no fim, um nome de arquivo comprido o esconderia.
  const detail = [
    attached ? 'Já anexado' : '',
    documentFileName(document) ?? 'Link',
    document.sizeBytes ? bytes(document.sizeBytes) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Pressable
      accessibilityRole={single ? 'button' : 'checkbox'}
      accessibilityLabel={`${document.description}, ${detail}`}
      accessibilityState={single ? { disabled } : { checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        pressed && { backgroundColor: colors.pressed },
        disabled && styles.disabled,
      ]}
    >
      <DocumentIcon document={document} />
      <View style={styles.fill}>
        <Text variant="medium" numberOfLines={2}>
          {document.description}
        </Text>
        <Text variant="small" tone="muted" numberOfLines={1} ellipsizeMode="middle">
          {detail}
        </Text>
      </View>
      <View style={styles.check}>
        {checked && <Icon name="check" size={20} color={colors.primary} strokeWidth={2} />}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  search: { marginHorizontal: space.lg, marginBottom: space.sm },
  list: { flexGrow: 1 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: size.touch + 12,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
  },
  disabled: { opacity: 0.5 },
  check: { width: 24, alignItems: 'center' },
  more: { paddingVertical: space.xl },
});
