import { StyleSheet, View } from 'react-native';
import { DOCUMENT_KIND_LABEL } from '@orvya/shared';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { Icon } from '@/components/Icon';
import { RowMeta, RowTitle } from '@/components/Row';
import { Text } from '@/components/Text';
import { useMembers } from '@/features/comum/lookups';
import { date } from '@/lib/format';
import { colors, space } from '@/theme';
import { ActionRow } from '@/components/ActionRow';
import { documentDetail, documentFileName } from './rules';
import type { DocumentItem } from './types';
import type { DocumentActions } from './useDocumentActions';

/** Lado da caixa do desenho; a linha entre dois documentos começa depois dela, no texto. */
export const DOCUMENT_ICON = 32;

/** Desenho do tipo do documento: o do arquivo ou o do link. */
export function DocumentIcon({
  document,
}: {
  document: Pick<DocumentItem, 'kind' | 'fileName' | 'mimeType' | 'description'>;
}) {
  return (
    <View style={styles.icon}>
      {document.kind === 'LINK' ? (
        <Icon name="link" size="button" color={colors.muted} />
      ) : (
        <FileTypeIcon name={documentFileName(document)} mime={document.mimeType} size={28} />
      )}
    </View>
  );
}

/** Documento numa lista: abre ao tocar; as demais ações ficam no "…", no toque longo e no gesto. */
export function DocumentRow({
  document,
  actions,
  hideRecord,
  hideContact,
}: {
  document: DocumentItem;
  actions: DocumentActions;
  /** Dentro do próprio processo, atendimento ou contato, o nome dele não se repete em cada linha. */
  hideRecord?: boolean;
  hideContact?: boolean;
}) {
  const { nameOf } = useMembers();
  const detail = documentDetail(document);
  const record = hideRecord ? null : (document.matter?.title ?? document.consultation?.subject ?? null);
  // O título do processo quase sempre já traz o nome da pessoa.
  const contact = record || hideContact ? null : (document.contact?.name ?? null);
  const responsible = nameOf(document.responsibleId);
  const edited = [responsible === '—' ? '' : responsible, date(document.updatedAt)]
    .filter(Boolean)
    .join(' · ');
  const busy = actions.busyId === document.id;
  return (
    <ActionRow
      name={document.description}
      busy={busy}
      onPress={() => {
        if (!busy) void actions.open(document);
      }}
      menu={actions.menuOf(document)}
      quick={
        actions.canManage(document)
          ? [
              { label: 'Editar', icon: 'edit', onPress: () => actions.edit(document) },
              {
                label: 'Excluir',
                icon: 'trash-alt',
                tone: 'danger',
                onPress: () => void actions.remove(document),
              },
            ]
          : undefined
      }
      leading={<DocumentIcon document={document} />}
      accessibilityLabel={[
        document.description,
        DOCUMENT_KIND_LABEL[document.kind],
        detail,
        record,
        contact,
        responsible === '—' ? '' : `responsável ${responsible}`,
        `última edição ${date(document.updatedAt)}`,
        document.shareWithClient && 'visível para o cliente',
        busy && 'abrindo',
      ]
        .filter(Boolean)
        .join(', ')}
    >
      <RowTitle lines={2}>{document.description}</RowTitle>
      {!!detail && (
        <Text variant="small" tone="muted" numberOfLines={1} ellipsizeMode="middle">
          {detail}
        </Text>
      )}
      {!!record && <RowMeta icon="folder">{record}</RowMeta>}
      {!!contact && <RowMeta icon="user">{contact}</RowMeta>}
      <View style={styles.edited}>
        <RowMeta>{edited}</RowMeta>
        {document.shareWithClient && (
          <Icon name="eye" size="small" color={colors.muted} label="Visível para o cliente" />
        )}
      </View>
    </ActionRow>
  );
}

const styles = StyleSheet.create({
  icon: { width: DOCUMENT_ICON, height: DOCUMENT_ICON, alignItems: 'center', justifyContent: 'center' },
  edited: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
