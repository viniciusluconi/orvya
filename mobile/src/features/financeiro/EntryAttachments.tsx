import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AddFileButton, AttachmentRow, type AddFileButtonProps } from '@/components/Attachments';
import { Divider } from '@/components/Card';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { confirm } from '@/lib/dialogs';
import { appendFile, openFile, totalBytes, type PickedFile } from '@/lib/files';
import { space } from '@/theme';
import { entryKey, type EntryAttachment, type EntryDetail } from './entries';
import { useFinancialAction } from './useFinancialAction';

/** Envia os arquivos de uma vez; a resposta é o lançamento já com eles. */
export function uploadEntryFiles(entryId: string, files: PickedFile[]) {
  const form = new FormData();
  for (const file of files) appendFile(form, 'files', file);
  return api.upload<EntryDetail>(`/financial/entries/${entryId}/attachments`, form, totalBytes(files));
}

/** Anexos de um lançamento já gravado: abrem no visualizador do iPhone e são salvos ou excluídos na hora. */
export function EntryAttachments({
  entryId,
  files,
  canEdit,
  addLabel = 'Adicionar anexo',
  addVariant,
}: {
  entryId: string;
  files: EntryAttachment[];
  canEdit: boolean;
  addLabel?: string;
  /** Largo nos formulários; do tamanho do texto num bloco do registro. */
  addVariant?: AddFileButtonProps['variant'];
}) {
  const client = useQueryClient();
  const toast = useToast();
  const { busy, run } = useFinancialAction();
  /** Arquivo sendo baixado ou excluído. */
  const [working, setWorking] = useState<string | null>(null);
  const keep = (entry: EntryDetail) => client.setQueryData(entryKey(entryId), entry);

  const open = async (file: EntryAttachment) => {
    setWorking(file.id);
    try {
      await openFile({ path: `/financial/entries/${entryId}/attachments/${file.index}`, name: file.name });
    } catch (error) {
      toast.error(error);
    } finally {
      setWorking(null);
    }
  };
  const add = (picked: PickedFile[]) =>
    run({
      loading: 'Enviando documentos…',
      done: picked.length === 1 ? 'Arquivo anexado.' : 'Arquivos anexados.',
      send: () => uploadEntryFiles(entryId, picked),
      onDone: keep,
    });
  const remove = async (file: EntryAttachment) => {
    const agreed = await confirm({
      title: 'Excluir documento?',
      message: `O arquivo "${file.name}" será excluído do lançamento.`,
      confirmLabel: 'Excluir mesmo assim',
      destructive: true,
    });
    if (!agreed) return;
    setWorking(file.id);
    await run({
      loading: 'Excluindo documento…',
      done: 'Documento excluído.',
      send: () => api.del<EntryDetail>(`/financial/entries/${entryId}/attachments/${file.id}`),
      onDone: keep,
    });
    setWorking(null);
  };

  return (
    <View style={styles.block}>
      {files.length > 0 && (
        <View>
          {files.map((file, index) => (
            <View key={file.id}>
              {index > 0 && <Divider />}
              <AttachmentRow
                name={file.name}
                loading={working === file.id}
                onPress={() => void open(file)}
                onRemove={canEdit ? () => void remove(file) : undefined}
                removeLabel={`Excluir ${file.name}`}
              />
            </View>
          ))}
        </View>
      )}
      {!files.length && !canEdit && <Text tone="muted">Nenhum anexo.</Text>}
      {canEdit && (
        <AddFileButton
          label={addLabel}
          variant={addVariant}
          loading={busy && !working}
          onPick={(picked) => void add(picked)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: space.md },
});
