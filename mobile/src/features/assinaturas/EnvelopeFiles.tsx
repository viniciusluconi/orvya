import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Card } from '@/components/Card';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { bytes } from '@/lib/format';
import { colors, hairline, size, space } from '@/theme';
import type { EnvelopeDetail } from './types';
import type { EnvelopeActions } from './useEnvelopeActions';

const withoutExtension = (name: string) => name.replace(/\.[a-z0-9]{1,5}$/i, '');

interface FileEntry {
  label: string;
  detail?: string;
  /** Nome que decide o ícone. */
  fileName: string;
  /** Sem isto, o arquivo só aparece na lista. */
  open?: () => Promise<void>;
  /** Vai para o compartilhamento do iPhone, e não para o visualizador. */
  shares?: boolean;
}

/** Arquivos do envelope: os assinados e as provas depois da conclusão; antes dela, só os nomes. */
export function EnvelopeFiles({
  envelope,
  actions,
  connected,
}: {
  envelope: EnvelopeDetail;
  actions: EnvelopeActions;
  connected: boolean;
}) {
  const completed = envelope.status === 'completed';
  const first = envelope.documents[0]?.name ?? envelope.subject;
  const name = withoutExtension(first);

  let entries: FileEntry[];
  let note: string | null = null;
  if (completed && connected) {
    entries = [
      {
        label: 'Documento assinado',
        detail: name,
        fileName: first,
        open: () => actions.openEnvelopeFile(envelope, 'signed'),
      },
      {
        label: 'Documento original',
        detail: name,
        fileName: first,
        open: () => actions.openEnvelopeFile(envelope, 'original'),
      },
      ...(envelope.hasCertificate || envelope.proofs.package
        ? [
            {
              label: 'Relatório',
              detail: 'Provas de integridade',
              fileName: 'relatorio.pdf',
              open: () => actions.openEnvelopeFile(envelope, 'certificate'),
            },
          ]
        : []),
      {
        label: 'Trilha completa (.zip)',
        detail: 'Assinado, original, comprovante e carimbo do tempo',
        fileName: 'trilha.zip',
        shares: true,
        open: () => actions.openEnvelopeFile(envelope, 'package'),
      },
    ];
  } else if (completed && envelope.signedDocument) {
    entries = [
      {
        label: 'Documento assinado',
        detail: envelope.signedDocument.description,
        fileName: envelope.signedDocument.fileName ?? 'documento.pdf',
        open: () => actions.openSigned(envelope),
      },
    ];
    note = 'O original e as provas voltam a abrir quando as assinaturas forem reativadas.';
  } else {
    entries = envelope.documents.map((document) => ({
      label: withoutExtension(document.name),
      detail: [document.pages ? `${document.pages} pág.` : '', document.size ? bytes(document.size) : '']
        .filter(Boolean)
        .join(' · '),
      fileName: document.name,
    }));
    note = completed
      ? 'Os documentos voltam a abrir quando as assinaturas forem reativadas.'
      : ['declined', 'voided', 'expired'].includes(envelope.status)
        ? 'Este envelope não terá documento assinado.'
        : 'O documento assinado fica disponível aqui quando todos concluírem.';
  }

  return (
    <Card title="Documentos" icon="file-alt" flush compact>
      {entries.map((entry, index) => (
        <FileLine key={`${index} ${entry.label}`} entry={entry} first={index === 0} />
      ))}
      {note && (
        <Text variant="small" tone="muted" style={styles.note}>
          {note}
        </Text>
      )}
    </Card>
  );
}

function FileLine({ entry, first }: { entry: FileEntry; first: boolean }) {
  const { label, detail, fileName, open, shares } = entry;
  const [busy, setBusy] = useState(false);
  const press = async () => {
    setBusy(true);
    await open?.();
    setBusy(false);
  };
  return (
    <Pressable
      accessible
      accessibilityRole={open ? 'button' : undefined}
      accessibilityLabel={detail ? `${label}, ${detail}` : label}
      accessibilityHint={open ? (shares ? 'Baixa o arquivo' : 'Abre o arquivo') : undefined}
      accessibilityState={open ? { busy } : undefined}
      disabled={!open || busy}
      onPress={() => void press()}
      style={({ pressed }) => [
        styles.line,
        !first && styles.divided,
        pressed && { backgroundColor: colors.pressed },
      ]}
    >
      <FileTypeIcon name={fileName} size={24} />
      <View style={styles.text}>
        <Text variant="medium" numberOfLines={2}>
          {label}
        </Text>
        {!!detail && (
          <Text variant="small" tone="muted" numberOfLines={2}>
            {detail}
          </Text>
        )}
      </View>
      {busy ? (
        <ActivityIndicator size="small" color={colors.muted} />
      ) : (
        open && <Icon name={shares ? 'share-alt' : 'eye'} size={18} color={colors.muted} />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: size.touch + 8,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  divided: { borderTopWidth: hairline, borderTopColor: colors.border },
  text: { flex: 1, gap: 2 },
  note: {
    marginTop: space.sm,
    paddingTop: space.md,
    paddingHorizontal: space.lg,
    borderTopWidth: hairline,
    borderTopColor: colors.border,
  },
});
