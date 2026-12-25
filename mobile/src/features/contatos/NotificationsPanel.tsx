import { CONTACT_NOTIFICATION_TYPE_LABEL } from '@orvya/shared';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, IconButton } from '@/components/Button';
import { Row, RowMeta, RowText } from '@/components/Row';
import { ListHeader, PagedList } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { confirm } from '@/lib/dialogs';
import { dateTime } from '@/lib/format';
import { useRefetchOnFocus } from '@/lib/lists';
import { labelOf } from './labels';
import { NOTIFICATION_SCHEDULE, NotificationSheet } from './NotificationSheet';
import { useContactNotifications, useNotificationsChange } from './queries';
import type { Contact, ContactNotification } from './types';

/** Avisos automáticos por e-mail ao cliente: andamentos, audiências e faturas. */
export function NotificationsPanel({ contact }: { contact: Contact }) {
  const perms = usePerms();
  const [adding, setAdding] = useState(false);
  const list = useContactNotifications(contact.id);
  useRefetchOnFocus(list.query);
  return (
    <>
      <PagedList
        list={list}
        header={
          perms.readOnly ? undefined : (
            <ListHeader>
              <Button
                title="Adicionar notificação"
                icon="plus"
                variant="neutral"
                onPress={() => setAdding(true)}
                style={styles.add}
              />
            </ListHeader>
          )
        }
        renderItem={(notification) => (
          <NotificationRow contactId={contact.id} notification={notification} readOnly={perms.readOnly} />
        )}
        empty={
          <EmptyState
            illustration="notifications"
            title="Nenhuma notificação cadastrada"
            description={
              perms.readOnly
                ? undefined
                : `Envie ao cliente, por e-mail, os andamentos, as audiências e as faturas. ${NOTIFICATION_SCHEDULE}`
            }
          />
        }
      />
      <NotificationSheet
        contactId={contact.id}
        emails={contact.emails}
        open={adding}
        onClose={() => setAdding(false)}
      />
    </>
  );
}

function NotificationRow({
  contactId,
  notification,
  readOnly,
}: {
  contactId: string;
  notification: ContactNotification;
  readOnly: boolean;
}) {
  const toast = useToast();
  const changeList = useNotificationsChange(contactId);
  const [removing, setRemoving] = useState(false);
  const { id, type, email, lastSentAt, isActive } = notification;
  const label = labelOf(CONTACT_NOTIFICATION_TYPE_LABEL, type) ?? '';
  const last = !isActive
    ? 'Descadastrado pelo cliente'
    : `Último envio: ${lastSentAt ? dateTime(lastSentAt) : '—'}`;

  const remove = async () => {
    const sure = await confirm({
      title: 'Remover notificação',
      message: `Deixar de enviar "${label}" para ${email}?`,
      confirmLabel: 'Remover',
      destructive: true,
    });
    if (!sure) return;
    setRemoving(true);
    const notice = toast.loading('Removendo notificação…');
    try {
      await api.del(`/contacts/${contactId}/notifications/${id}`);
      toast.success('Notificação removida.', { id: notice });
      changeList((items) => items.filter((item) => item.id !== id));
    } catch (error) {
      toast.error(error, { id: notice });
      setRemoving(false);
    }
  };

  return (
    <Row
      trailing={
        !readOnly && (
          <IconButton
            icon="trash-alt"
            label={`Remover notificação: ${label}, ${email}`}
            small
            loading={removing}
            onPress={() => void remove()}
          />
        )
      }
    >
      {/* Lidos de uma vez pelo VoiceOver, que assim ainda alcança a lixeira. */}
      <View accessible style={styles.texts}>
        <Text variant="medium">{label}</Text>
        <RowText lines={2}>{email}</RowText>
        <RowMeta>{last}</RowMeta>
      </View>
    </Row>
  );
}

const styles = StyleSheet.create({
  // Sem o botão em cima, o bloco da lista encostaria nas abas da ficha.
  add: { alignSelf: 'flex-end' },
  texts: { gap: 3 },
});
