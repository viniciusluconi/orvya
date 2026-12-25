import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { blockShape, useBlockLift, useFill, useGrouped } from '@/components/Surface';
import { Text } from '@/components/Text';
import { bytes } from '@/lib/format';
import { colors, radius, space } from '@/theme';
import { DocumentIcon } from './DocumentRow';
import { documentDetail } from './rules';
import type { DocumentItem } from './types';
import type { DocumentActions } from './useDocumentActions';

/** O arquivo ou o endereço do documento, que abre ao tocar: um bloco na consulta e, no formulário, um campo. */
export function OpenCard({
  document,
  actions,
  note,
}: {
  document: DocumentItem;
  actions: DocumentActions;
  /** No lugar do tamanho (ex.: o arquivo que vai ser trocado). */
  note?: string;
}) {
  const lift = useBlockLift();
  const fill = useFill();
  const corners = useGrouped() ? radius.card : radius.control;
  const link = document.kind === 'LINK';
  const busy = actions.busyId === document.id;
  const name = document.fileName ?? (link ? document.url : document.description) ?? '';
  const size = document.sizeBytes ? bytes(document.sizeBytes) : '';
  // Sem arquivo, o documento escrito no Orvya diz de que modelo veio; o endereço do link já é o nome.
  const detail = note ?? (document.fileName || link ? size : documentDetail(document));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[name, detail].filter(Boolean).join(', ')}
      accessibilityHint={link ? 'Abre o link' : 'Abre o arquivo'}
      accessibilityState={{ busy }}
      disabled={busy}
      onPress={() => void actions.open(document)}
      style={({ pressed }) => [
        styles.card,
        lift,
        { borderRadius: corners, backgroundColor: pressed ? colors.neutralPressed : fill },
      ]}
    >
      <DocumentIcon document={document} />
      <View style={styles.text}>
        <Text numberOfLines={2}>{name}</Text>
        {!!detail && (
          <Text variant="small" tone="muted">
            {detail}
          </Text>
        )}
      </View>
      {busy ? (
        <ActivityIndicator size="small" color={colors.muted} />
      ) : (
        <Icon name={link ? 'external-link' : 'eye'} />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    ...blockShape,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  text: { flex: 1, gap: 2 },
});
