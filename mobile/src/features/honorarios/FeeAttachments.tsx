import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { View } from 'react-native';
import { AddFileButton, AttachmentRow } from '@/components/Attachments';
import { Card, Divider } from '@/components/Card';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { confirm } from '@/lib/dialogs';
import { appendFile, openFile, shareFile, totalBytes, type PickedFile } from '@/lib/files';
import { useRefreshAreas } from '@/lib/refresh';
import { space } from '@/theme';
import type { Expense, FeeAttachment } from './types';

/** Comprovantes de uma despesa já gravada: abrem no visualizador do iPhone e são salvos ou removidos na hora. */
export function FeeAttachments({ expense, canChange }: { expense: Expense; canChange: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  const refresh = useRefreshAreas();
  /** Arquivo em uso, ou `new` durante o envio: um de cada vez, porque a posição na lista muda a cada gravação. */
  const [working, setWorking] = useState<string | null>(null);
  const path = `/expenses/${expense.id}/attachments`;

  const show = async (file: FeeAttachment, present: typeof openFile) => {
    setWorking(file.id);
    try {
      await present({ path: `${path}/${file.index}`, name: file.name });
    } catch (error) {
      toast.error(error);
    } finally {
      setWorking(null);
    }
  };

  const change = async (
    key: string,
    texts: [running: string, done: string],
    send: () => Promise<Expense>,
  ) => {
    setWorking(key);
    const id = toast.loading(texts[0]);
    try {
      const saved = await send();
      client.setQueryData(['billing', 'expenses', 'item', expense.id], saved);
      toast.success(texts[1], { id });
    } catch (error) {
      toast.error(error, { id });
    } finally {
      setWorking(null);
      // A recusa pode ser por uma lista desatualizada: a tela passa a mostrar a que está no servidor.
      void refresh('billing');
    }
  };

  const add = (files: PickedFile[]) =>
    change('new', ['Enviando anexos…', files.length === 1 ? 'Anexo salvo.' : 'Anexos salvos.'], () => {
      const form = new FormData();
      for (const file of files) appendFile(form, 'files', file);
      return api.upload<Expense>(path, form, totalBytes(files));
    });

  const remove = async (file: FeeAttachment) => {
    const agreed = await confirm({
      title: 'Remover anexo?',
      message: `O arquivo "${file.name}" será excluído da despesa.`,
      confirmLabel: 'Remover',
      destructive: true,
    });
    if (agreed)
      await change(file.id, ['Removendo anexo…', 'Anexo removido.'], () =>
        api.del<Expense>(`${path}/${file.index}`, undefined, { query: { id: file.id } }),
      );
  };

  const files = expense.attachments;
  return (
    <Card title="Anexos">
      <View style={{ gap: space.md }}>
        {files.length > 0 && (
          <View>
            {files.map((file, index) => (
              <View key={file.id}>
                {index > 0 && <Divider />}
                <AttachmentRow
                  name={file.name}
                  loading={working === file.id}
                  onPress={() => void show(file, openFile)}
                  menu={{
                    actions: [
                      { label: 'Abrir', icon: 'eye', onPress: () => void show(file, openFile) },
                      {
                        label: 'Compartilhar',
                        icon: 'share-alt',
                        onPress: () => void show(file, shareFile),
                      },
                      {
                        label: 'Remover',
                        icon: 'trash-alt',
                        destructive: true,
                        hidden: !canChange,
                        onPress: () => void remove(file),
                      },
                    ],
                  }}
                />
              </View>
            ))}
          </View>
        )}
        {!files.length && !canChange && <Text tone="muted">Nenhum anexo.</Text>}
        {canChange && (
          <AddFileButton
            label="Carregar documento (comprovante)"
            variant="small"
            loading={working === 'new'}
            disabled={!!working}
            onPick={(picked) => void add(picked)}
          />
        )}
      </View>
    </Card>
  );
}
