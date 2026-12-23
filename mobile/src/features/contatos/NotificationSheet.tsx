import { CONTACT_NOTIFICATION_TYPE_LABEL, contactEmailSchema } from '@orvya/shared';
import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { Button } from '@/components/Button';
import { TextField } from '@/components/Field';
import { useForm } from '@/components/FormScreen';
import { SelectField } from '@/components/Select';
import { Sheet } from '@/components/Sheet';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { confirmDiscard } from '@/lib/dialogs';
import { space } from '@/theme';
import { useNotificationsChange } from './queries';
import type { ContactNotification, Email } from './types';

export const NOTIFICATION_SCHEDULE = 'Um e-mail por dia, às 7h30, só quando há novidade.';

/** O que cada aviso leva ao cliente. */
const CONTENT: Record<string, string> = {
  MOVEMENTS:
    'Os andamentos novos dos tribunais e os marcados para o cliente, nos processos em que ele é cliente.',
  HEARINGS: 'As audiências marcadas nos processos em que ele é cliente.',
  BILLS: 'As faturas emitidas em nome dele, com o link de pagamento.',
};

const TYPES = Object.entries(CONTACT_NOTIFICATION_TYPE_LABEL).map(([value, label]) => ({ value, label }));
const OTHER = 'outro';

interface NotificationSheetProps {
  contactId: string;
  emails: Email[];
  open: boolean;
  onClose: () => void;
}

/** "Adicionar notificação". Cada abertura começa do zero. */
export function NotificationSheet({ open, ...props }: NotificationSheetProps) {
  const [opening, setOpening] = useState({ open, count: 0 });
  if (open !== opening.open) setOpening({ open, count: opening.count + (open ? 1 : 0) });
  return <NotificationForm key={opening.count} open={open} {...props} />;
}

function NotificationForm({ contactId, emails, open, onClose }: NotificationSheetProps) {
  const toast = useToast();
  const changeList = useNotificationsChange(contactId);
  const form = useForm({ type: 'MOVEMENTS', email: emails[0]?.address ?? '' });
  const { type, email } = form.values;
  // Com vários e-mails no cadastro, a pessoa escolhe um deles ou digita outro.
  const [typing, setTyping] = useState(emails.length < 2);

  const close = async () => {
    if (form.submitting) return;
    if (!form.dirty || (await confirmDiscard())) onClose();
  };

  const validate = (): Record<string, string> => {
    const checked = contactEmailSchema.safeParse({ address: email });
    return checked.success ? {} : { email: checked.error.issues[0].message };
  };

  const save = async () => {
    const notice = toast.loading('Adicionando notificação…');
    try {
      const added = await api.post<ContactNotification>(`/contacts/${contactId}/notifications`, {
        type,
        email: email.trim(),
      });
      changeList((items) => [...items, added]);
      toast.success('Notificação adicionada.', { id: notice });
    } catch (error) {
      toast.dismiss(notice);
      throw error;
    }
  };

  const submit = async () => {
    if (await form.submit(validate, save)) onClose();
  };

  return (
    <Sheet
      open={open}
      onClose={() => void close()}
      title="Adicionar notificação"
      locked={form.submitting}
      footer={
        <>
          <Button
            title="Cancelar"
            variant="neutral"
            size="lg"
            style={styles.fill}
            disabled={form.submitting}
            onPress={() => void close()}
          />
          <Button
            title="Salvar"
            size="lg"
            style={styles.fill}
            loading={form.submitting}
            onPress={() => void submit()}
          />
        </>
      }
    >
      {/* Num iPhone pequeno, com o teclado aberto, o campo do outro e-mail só aparece rolando. */}
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.fields}>
        <SelectField
          label="Tipo"
          required
          error={form.errors.type}
          hint={[CONTENT[type], NOTIFICATION_SCHEDULE].filter(Boolean).join(' ')}
          value={type}
          onChange={(next) => next && form.set({ type: next })}
          options={TYPES}
        />
        {emails.length > 1 && (
          <SelectField
            label="E-mail"
            required
            error={typing ? undefined : form.errors.email}
            value={typing ? OTHER : email}
            onChange={(next) => {
              setTyping(next === OTHER);
              form.set({ email: next === OTHER ? '' : (next ?? '') });
            }}
            options={[
              ...emails.map(({ address }) => ({ value: address, label: address })),
              { value: OTHER, label: 'Outro e-mail' },
            ]}
          />
        )}
        {typing && (
          <TextField
            label={emails.length > 1 ? 'Outro e-mail' : 'E-mail'}
            required
            error={form.errors.email}
            value={email}
            onChangeText={(next) => form.set({ email: next })}
            placeholder="email@exemplo.com.br"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
          />
        )}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  fields: { gap: space.xl, paddingHorizontal: space.lg, paddingBottom: space.md },
});
