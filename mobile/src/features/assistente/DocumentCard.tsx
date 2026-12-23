import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button, ButtonRow } from '@/components/Button';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { usePerms } from '@/lib/auth';
import { date } from '@/lib/format';
import { colors, radius, space } from '@/theme';
import {
  chooseFormat,
  formatName,
  mainFile,
  openSavedDocument,
  useDocumentFiles,
  useSavedDraft,
} from './documents';
import { DraftSheet } from './DraftSheet';
import type { ReadyDocument } from './message';
import type { DraftProposal, FileProposal } from './types';

interface CardProps {
  createdAt: string | null;
  chatId: string | null;
}

/** Documento pronto: abrir, compartilhar e guardar nos documentos do Orvya. */
export function DocumentCard({ document, ...props }: CardProps & { document: ReadyDocument }) {
  return document.type === 'FILE' ? (
    <FileCard file={document} {...props} />
  ) : (
    <DraftCard draft={document} {...props} />
  );
}

/** De onde o arquivo veio, quando não é uma peça. Boletos e assinados já vão sozinhos para os documentos. */
const ORIGINS: Partial<Record<string, string>> = {
  CHARGES: 'Boletos da cobrança',
  SIGNATURES: 'Assinatura digital',
};

function FileCard({ file, createdAt, chatId }: CardProps & { file: FileProposal }) {
  const { readOnly } = usePerms();
  const actions = useDocumentFiles(chatId);
  const { files, title } = file;
  const origin = ORIGINS[file.source?.kind ?? ''];
  const main = mainFile(files);
  const savedId = files.find((other) => other.documentId)?.documentId;
  const unsaved = files.some((other) => !other.documentId);
  return (
    <Frame
      title={title}
      icon={<FileTypeIcon name={main?.name} mime={main?.mime} size={24} />}
      details={[
        createdAt && `Gerado em ${date(createdAt)}`,
        origin,
        files.map(formatName).join(' e '),
        savedId && 'Salvo nos documentos',
      ]}
      review={!origin}
      onOpen={main && (() => void actions.open(main))}
    >
      {main ? (
        <ButtonRow>
          <Button
            title="Abrir"
            size="sm"
            accessibilityLabel={`Abrir ${title}`}
            onPress={() =>
              chooseFormat(files, 'Abrir em qual formato?', (chosen) => void actions.open(chosen))
            }
          />
          <Button
            title="Compartilhar"
            size="sm"
            variant="neutral"
            accessibilityLabel={`Compartilhar ${title}`}
            onPress={() =>
              chooseFormat(files, 'Compartilhar em qual formato?', (chosen) => void actions.share(chosen))
            }
          />
          {unsaved && !origin && !readOnly && (
            <Button
              title="Salvar nos documentos"
              size="sm"
              variant="neutral"
              loading={actions.saving}
              onPress={() => void actions.save(file)}
            />
          )}
          {!unsaved && savedId && (
            <Button
              title="Abrir nos documentos"
              size="sm"
              variant="neutral"
              onPress={() => openSavedDocument(savedId)}
            />
          )}
        </ButtonRow>
      ) : (
        <Text variant="small" tone="muted">
          O arquivo não está mais disponível.
        </Text>
      )}
    </Frame>
  );
}

function DraftCard({ draft, createdAt }: CardProps & { draft: DraftProposal }) {
  const [reading, setReading] = useState(false);
  const savedId = useSavedDraft(draft);
  const read = () => setReading(true);
  return (
    <>
      <Frame
        title={draft.title}
        icon={<Icon name="file-alt" size={20} />}
        details={[createdAt && `Gerado em ${date(createdAt)}`, 'Minuta', savedId && 'Salvo nos documentos']}
        review
        onOpen={read}
      >
        <ButtonRow>
          <Button title="Abrir" size="sm" accessibilityLabel={`Abrir ${draft.title}`} onPress={read} />
          {savedId && (
            <Button
              title="Abrir nos documentos"
              size="sm"
              variant="neutral"
              onPress={() => openSavedDocument(savedId)}
            />
          )}
        </ButtonRow>
      </Frame>
      <DraftSheet draft={reading ? draft : null} onClose={() => setReading(false)} />
    </>
  );
}

function Frame({
  title,
  icon,
  details,
  review,
  onOpen,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  details: (string | null | undefined)[];
  /** Peça escrita pelo Assistente: precisa ser conferida antes de ir a um processo. */
  review: boolean;
  onOpen?: () => void;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.document}>
      <View style={styles.card}>
        <Pressable
          disabled={!onOpen}
          onPress={onOpen}
          style={({ pressed }) => [styles.head, pressed && styles.pressed]}
        >
          <View style={styles.icon}>{icon}</View>
          <View style={styles.texts}>
            <Text variant="medium">{title}</Text>
            <Text variant="small" tone="muted">
              {details.filter(Boolean).join(' · ')}
            </Text>
          </View>
        </Pressable>
        {children}
      </View>
      {review && <Text>Revise e valide o conteúdo antes de qualquer uso processual.</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  document: { gap: space.sm },
  card: {
    gap: space.md,
    padding: space.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sheet,
    borderCurve: 'continuous',
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  pressed: { opacity: 0.6 },
  icon: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.control,
    backgroundColor: colors.neutral,
  },
  texts: { flex: 1, gap: 2 },
});
