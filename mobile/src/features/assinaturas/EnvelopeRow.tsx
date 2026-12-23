import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { RowMeta } from '@/components/Row';
import { Text } from '@/components/Text';
import { ActionRow } from '@/features/documentos/ActionRow';
import { dateTime } from '@/lib/format';
import { space } from '@/theme';
import { inProgress, STATUS, waitingText } from './labels';
import { withoutProvider } from './service';
import type { EnvelopeItem } from './types';
import { envelopeHref, type EnvelopeActions } from './useEnvelopeActions';

/** Situação na lista: em curso, o selo cheio "Pendente" e quem está na vez; nos demais, o selo do estado. */
function StatusLine({ envelope }: { envelope: EnvelopeItem }) {
  const pending = inProgress(envelope.status);
  const { label, tone } = STATUS[envelope.status] ?? STATUS.created;
  return (
    <View style={styles.status}>
      <Badge tone={pending ? 'warning' : tone} solid={pending || tone === 'success'}>
        {pending ? 'Pendente' : (withoutProvider(envelope.statusLabel) ?? label)}
      </Badge>
      {pending && (
        <Text variant="small" numberOfLines={1} style={styles.waiting}>
          {waitingText(envelope)}
        </Text>
      )}
    </View>
  );
}

/** Envelope numa lista: abre os detalhes ao tocar; as ações ficam no "…", no toque longo e no gesto. */
export function EnvelopeRow({
  envelope,
  actions,
  hideContact,
}: {
  envelope: EnvelopeItem;
  actions: EnvelopeActions;
  hideContact?: boolean;
}) {
  const recipients = envelope.recipientsText;
  // O nome que já está em "Para:" não se repete como contato.
  const contact =
    !hideContact &&
    envelope.contact &&
    !recipients.toLocaleLowerCase('pt-BR').includes(envelope.contact.name.toLocaleLowerCase('pt-BR'))
      ? envelope.contact.name
      : null;
  const pending = inProgress(envelope.status);
  const moment = envelope.deletedAt
    ? `Excluído em ${dateTime(envelope.deletedAt)}${envelope.deletedBy?.name ? ` por ${envelope.deletedBy.name}` : ''}`
    : `Última alteração em ${dateTime(envelope.updatedAt)}`;
  return (
    <ActionRow
      name={envelope.subject}
      busy={actions.isBusy(envelope)}
      onPress={() => router.push(envelopeHref(envelope.id))}
      onMenu={() => actions.menu(envelope)}
      quick={actions.quick(envelope)}
      accessibilityLabel={[
        envelope.subject,
        pending
          ? `Pendente, ${envelope.progress}% assinado, ${waitingText(envelope)}`
          : STATUS[envelope.status]?.label,
        recipients ? `Para: ${recipients}` : 'Sem destinatários',
        contact && `Contato: ${contact}`,
        envelope.matter && `Processo: ${envelope.matter.title}`,
        moment,
      ]
        .filter(Boolean)
        .join(', ')}
    >
      <Text variant="medium" numberOfLines={2}>
        {envelope.subject}
      </Text>
      <Text variant="small" tone="muted" numberOfLines={1}>
        {recipients ? `Para: ${recipients}` : 'Sem destinatários'}
      </Text>
      {!!contact && <RowMeta icon="user">{contact}</RowMeta>}
      {envelope.matter && <RowMeta icon="folder">{envelope.matter.title}</RowMeta>}
      <StatusLine envelope={envelope} />
      <RowMeta>{moment}</RowMeta>
    </ActionRow>
  );
}

const styles = StyleSheet.create({
  status: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 2 },
  waiting: { flexShrink: 1 },
});
