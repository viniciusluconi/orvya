import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { MenuGroup, MenuRow, Row, RowMeta, RowText } from '@/components/Row';
import { ListHeader, PagedList } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { openForm, type RecordRef } from '@/features/comum/context';
import { spoken } from '@/features/contatos/labels';
import { useRefetchOnFocus } from '@/features/processos/queries';
import { usePerms } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { colors, space } from '@/theme';
import { useMatterRecipients, useMessages } from './queries';
import { CHANNEL_LABEL, messageStatus, type ContactMessage } from './types';

/** E-mails e conversas de WhatsApp com o cliente, com "Enviar mensagem". Ocupa a área que recebe e rola sozinho. */
export function MessagesPanel({ contact, matter }: { contact?: RecordRef; matter?: RecordRef }) {
  const perms = usePerms();
  const list = useMessages(matter ? { matterId: matter.id } : { contactId: contact?.id });
  useRefetchOnFocus(list.query);
  // No processo, a mensagem vai para uma das partes; sem partes, não há para quem enviar.
  const recipients = useMatterRecipients(contact ? undefined : matter?.id);
  const canSend = !perms.readOnly && (!!contact || !!recipients.data?.length);
  const [shown, setShown] = useState<ContactMessage | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <PagedList
        list={list}
        header={
          <ListHeader>
            <View style={styles.intro}>
              <Text tone="muted" style={styles.introText}>
                E-mails e conversas de WhatsApp com o cliente, um por vez.
              </Text>
              {canSend && (
                <Button
                  title="Enviar mensagem"
                  onPress={() => openForm('/contatos/mensagem', { contact, matter })}
                />
              )}
            </View>
          </ListHeader>
        }
        renderItem={(message) => (
          <MessageRow
            message={message}
            inMatter={!!matter}
            onPress={() => {
              setShown(message);
              setOpen(true);
            }}
          />
        )}
        empty={
          <EmptyState
            illustration="inbox"
            title="Nenhuma mensagem enviada"
            description={
              canSend ? 'Envie e-mails ou abra conversas de WhatsApp com o cliente por aqui.' : undefined
            }
          />
        }
      />
      <MessageSheet message={shown} open={open} inMatter={!!matter} onClose={() => setOpen(false)} />
    </>
  );
}

function MessageRow({
  message,
  inMatter,
  onPress,
}: {
  message: ContactMessage;
  inMatter: boolean;
  onPress: () => void;
}) {
  const status = messageStatus(message.status);
  const preview = message.body.replace(/\s+/g, ' ').trim();
  const when = dateTime(message.createdAt);
  const to = [inMatter && message.contact.name, message.toAddress].filter(Boolean).join(' · ');
  return (
    <Row
      onPress={onPress}
      accessibilityLabel={[
        CHANNEL_LABEL[message.channel],
        message.subject ?? preview,
        status.label,
        `para ${spoken(to)}`,
        when,
        message.sentBy.name && `por ${message.sentBy.name}`,
      ]
        .filter(Boolean)
        .join(', ')}
      leading={
        <Icon
          name={message.channel === 'EMAIL' ? 'envelope' : 'whatsapp'}
          size={20}
          color={colors.muted}
          style={styles.icon}
        />
      }
    >
      <View style={styles.top}>
        <Text variant="medium" numberOfLines={message.subject ? 1 : 2} style={styles.fill}>
          {message.subject ?? preview}
        </Text>
        <Badge tone={status.tone}>{status.label}</Badge>
      </View>
      {!!message.subject && (
        <RowText muted lines={2}>
          {preview}
        </RowText>
      )}
      <RowMeta>{`Para ${to}`}</RowMeta>
      {!inMatter && !!message.matter && <RowMeta icon="folder">{message.matter.title}</RowMeta>}
      <RowMeta>{[when, message.sentBy.name].filter(Boolean).join(' · ')}</RowMeta>
    </Row>
  );
}

function MessageSheet({
  message,
  open,
  inMatter,
  onClose,
}: {
  /** Continua com a última mensagem enquanto a folha desce. */
  message: ContactMessage | null;
  open: boolean;
  inMatter: boolean;
  onClose: () => void;
}) {
  if (!message) return null;
  const { channel, contact, toAddress, sentBy, matter } = message;
  const status = messageStatus(message.status);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={message.subject ?? CHANNEL_LABEL[channel]}
      description={`${CHANNEL_LABEL[channel]} para ${[contact.name, toAddress].filter(Boolean).join(', ')}, em ${dateTime(message.createdAt)}${sentBy.name ? `, por ${sentBy.name}` : ''}.`}
    >
      <ScrollView contentContainerStyle={styles.message}>
        <Badge tone={status.tone}>{status.label}</Badge>
        <Text variant="reading" selectable>
          {message.body}
        </Text>
        {!inMatter && matter && (
          <MenuGroup title="Processo">
            <MenuRow
              icon="folder"
              label={matter.title}
              last
              onPress={() => {
                onClose();
                router.push(`/processos/${matter.id}` as Href);
              }}
            />
          </MenuGroup>
        )}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  intro: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.md },
  introText: { flexGrow: 1, flexBasis: 160, flexShrink: 1 },
  icon: { marginTop: 1 },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  message: { gap: space.lg, paddingHorizontal: space.lg, paddingBottom: space.sm },
});
