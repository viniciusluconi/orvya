import { useState } from 'react';
import { ScrollView, Share, StyleSheet } from 'react-native';
import { Button } from '@/components/Button';
import { Sheet } from '@/components/Sheet';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { useRefreshAreas } from '@/lib/refresh';
import { space } from '@/theme';
import { CopyButton } from './CopyButton';
import { openSavedDocument, useRememberDraft, useSavedDraft } from './documents';
import { assistantError } from './errors';
import { Markdown } from './MarkdownView';
import { markdownToHtml, markdownToText } from './markdownOutput';
import type { DraftProposal } from './types';

/** Minuta em texto, das conversas antigas: ler, copiar, compartilhar e guardar nos documentos do Orvya. */
export function DraftSheet({
  draft,
  onClose,
}: {
  /** Vazia, a folha está fechada. */
  draft: DraftProposal | null;
  onClose: () => void;
}) {
  const { readOnly } = usePerms();
  const toast = useToast();
  const refresh = useRefreshAreas();
  const remember = useRememberDraft();
  const savedId = useSavedDraft(draft);
  const [saving, setSaving] = useState(false);
  // O conteúdo continua à vista enquanto a folha desce.
  const [shown, setShown] = useState(draft);
  if (draft && draft !== shown) setShown(draft);
  if (!shown) return null;

  const save = async () => {
    setSaving(true);
    try {
      const saved = await api.post<{ id: string }>('/documents/draft', {
        description: shown.title.slice(0, 190),
        contentHtml: markdownToHtml(shown.content),
        matterId: shown.matterId ?? undefined,
        contactId: shown.contactId ?? undefined,
        origin: 'CAPTAIN',
        blankTemplate: shown.blankTemplate === true,
      });
      remember(shown, saved.id);
      // A folha sai antes: o documento abre numa tela que ficaria por baixo dela.
      onClose();
      toast.success('Minuta salva nos documentos.', {
        action: { label: 'Abrir', onPress: () => openSavedDocument(saved.id) },
      });
      void refresh('documents');
    } catch (error) {
      toast.error(assistantError(error));
    } finally {
      setSaving(false);
    }
  };

  const text = () => markdownToText(shown.content);
  return (
    <Sheet
      open={!!draft}
      onClose={onClose}
      title={shown.title}
      tall
      action={<CopyButton label="Copiar tudo" text={text} message="Minuta copiada." />}
      footer={
        <>
          <Button
            title="Compartilhar"
            variant="neutral"
            size="lg"
            style={styles.button}
            onPress={() => void Share.share({ title: shown.title, message: text() }).catch(() => undefined)}
          />
          {!readOnly && !savedId && (
            <Button
              title="Salvar"
              size="lg"
              accessibilityLabel="Salvar nos documentos"
              loading={saving}
              style={styles.button}
              onPress={() => void save()}
            />
          )}
        </>
      }
    >
      <ScrollView contentContainerStyle={styles.content}>
        <Markdown text={shown.content} />
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, paddingBottom: space.xxl },
  button: { flex: 1 },
});
