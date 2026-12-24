import { useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { openFile } from '@/lib/files';
import { colors, space } from '@/theme';
import { courtError } from './rules';
import type { CourtDocument, Movement } from './types';

/** O tribunal é lido na hora: um processo pode levar mais de dois minutos. */
const LIST_TIMEOUT = 160_000;

/** Lista dos documentos de um andamento; vazia enquanto não chega ou quando o tribunal não respondeu por ele. */
export interface CourtDocumentList {
  loading: boolean;
  items: CourtDocument[] | undefined;
}

type Batch = { items: { movementId: string; items: CourtDocument[] }[] };

const NOTHING: CourtDocumentList = { loading: false, items: undefined };

function combine(results: UseQueryResult<Batch>[]) {
  const found = new Map<string, CourtDocument[]>();
  for (const { data } of results)
    for (const entry of data?.items ?? []) found.set(entry.movementId, entry.items);
  return { found, loading: results.some((result) => result.isFetching && !result.data) };
}

/**
 * Documentos do tribunal dos andamentos à vista: um pedido por página da lista, e o servidor abre o tribunal uma vez para
 * todos. A chave fica fora da área `matters` de propósito: gravar algo no processo não pode reler o tribunal.
 */
export function useCourtDocuments(matterId: string, pages: Movement[][]) {
  const batches = pages
    .map((page) => page.filter((movement) => movement.courtDocuments).map((movement) => movement.id))
    .filter((ids) => ids.length > 0);
  const { found, loading } = useQueries({
    queries: batches.map((ids) => ({
      queryKey: ['court-documents', matterId, ids],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.get<Batch>(
          `/matters/${matterId}/court-documents`,
          { movements: ids.join(',') },
          { signal, timeout: LIST_TIMEOUT },
        ),
      staleTime: 30 * 60_000,
      retry: false,
    })),
    combine,
  });
  return (movement: Movement): CourtDocumentList => {
    if (!movement.courtDocuments) return NOTHING;
    const items = found.get(movement.id);
    return { items, loading: !items && loading };
  };
}

/** Extensão informada pelo tribunal no nome, para o visualizador reconhecer o arquivo. */
export const courtFileName = ({ name, type }: CourtDocument) =>
  type && !name.toLowerCase().endsWith(`.${type.toLowerCase()}`) ? `${name}.${type}` : name;

/** Documentos de um andamento, abertos no tribunal ao tocar. Sem documentos, não ocupa espaço. */
export function CourtDocuments({ movement, list }: { movement: Movement; list: CourtDocumentList }) {
  const [asked, setAsked] = useState(false);
  const path = `/matters/${movement.matterId}/movements/${movement.id}/court-documents`;
  // Quando o tribunal não respondeu por este andamento no pedido da página, a pessoa pode insistir só nele.
  const retry = useQuery({
    queryKey: ['court-documents', movement.matterId, movement.id],
    queryFn: ({ signal }) =>
      api.get<{ items: CourtDocument[] }>(path, undefined, { signal, timeout: LIST_TIMEOUT }),
    enabled: asked && !list.items,
    staleTime: 30 * 60_000,
    retry: false,
  });
  if (!movement.courtDocuments) return null;
  const items = list.items ?? retry.data?.items;
  if (items) {
    if (!items.length) {
      if (!asked) return null;
      return <Text tone="muted">Nenhum documento neste andamento no tribunal</Text>;
    }
    return (
      <View style={styles.list}>
        {items.map((document) => (
          <DocumentLink key={document.id} path={path} document={document} />
        ))}
      </View>
    );
  }
  if (list.loading || retry.isFetching)
    return (
      <View style={styles.document}>
        <ActivityIndicator size="small" color={colors.muted} />
        <Text variant="small" tone="muted">
          Buscando os documentos no tribunal…
        </Text>
      </View>
    );
  const problem = retry.error && courtError(retry.error);
  return (
    <View style={styles.retry}>
      {!!problem && <Text tone="muted">{typeof problem === 'string' ? problem : errorMessage(problem)}</Text>}
      <Button
        title={asked ? 'Tentar de novo' : 'Buscar documentos do tribunal'}
        variant="neutral"
        size="sm"
        onPress={() => (asked ? void retry.refetch() : setAsked(true))}
        style={styles.button}
      />
    </View>
  );
}

function DocumentLink({ path, document }: { path: string; document: CourtDocument }) {
  const toast = useToast();
  const [opening, setOpening] = useState(false);
  const name = courtFileName(document);
  const open = async () => {
    setOpening(true);
    const id = toast.loading('Baixando documento…');
    try {
      await openFile({ path: `${path}/${encodeURIComponent(document.id)}`, name, title: document.name });
      toast.dismiss(id);
    } catch (error) {
      toast.error(courtError(error), { id });
    } finally {
      setOpening(false);
    }
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={document.name}
      accessibilityHint="Abre o documento do tribunal"
      accessibilityState={{ disabled: opening, busy: opening }}
      disabled={opening}
      hitSlop={{ top: 2, bottom: 2 }}
      onPress={() => void open()}
      style={({ pressed }) => [styles.document, pressed && styles.pressed]}
    >
      {opening ? (
        <ActivityIndicator size="small" color={colors.muted} />
      ) : (
        <FileTypeIcon name={name} size={20} />
      )}
      <Text tone="primary" style={styles.name}>
        {document.name}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  list: { gap: 2 },
  document: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 36 },
  name: { flex: 1 },
  pressed: { opacity: 0.6 },
  retry: { gap: space.sm, paddingVertical: space.xs },
  button: { alignSelf: 'flex-start' },
});
