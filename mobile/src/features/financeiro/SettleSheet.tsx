import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { Button } from '@/components/Button';
import { useToday } from '@/components/Calendar';
import { DateField } from '@/components/DateFields';
import { Field } from '@/components/Field';
import { SelectField } from '@/components/Select';
import { Sheet } from '@/components/Sheet';
import { space } from '@/theme';
import { accountOptions, useAccounts, type Account } from './accounts';
import { useEntry, type Entry } from './entries';
import { EntryAttachments } from './EntryAttachments';

export interface SettleValues {
  date: string;
  /** Vazio mantém a conta do lançamento. */
  accountId: string | null;
}

/** Baixa de um lançamento ou de uma fatura: a data, a conta e, no lançamento, o comprovante. */
export function SettleSheet({
  open,
  title,
  confirmLabel,
  account,
  entry,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  confirmLabel: string;
  /** Conta atual do registro, que já vem escolhida. */
  account: Pick<Account, 'id' | 'name'> | null;
  /** Lançamento que recebe o comprovante. */
  entry?: Pick<Entry, 'id' | 'attachments'>;
  onClose: () => void;
  /** Devolve se gravou; a folha só fecha quando sim. */
  onConfirm: (values: SettleValues) => Promise<boolean>;
}) {
  const today = useToday();
  const accountId = account?.id ?? null;
  const accounts = useAccounts(open);
  // A lista já traz os anexos; a consulta só mantém em dia os que entram ou saem por aqui.
  const files = useEntry(entry?.id ?? '', open && !!entry).data?.attachments ?? entry?.attachments;
  const [values, setValues] = useState<{ date: string | null; accountId: string | null }>({
    date: today,
    accountId,
  });
  const [saving, setSaving] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setValues({ date: today, accountId });
  }
  const { date } = values;
  const submit = async () => {
    if (!date) return;
    setSaving(true);
    const saved = await onConfirm({ date, accountId: values.accountId });
    setSaving(false);
    if (saved) onClose();
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      locked={saving}
      footer={
        <Button
          title={confirmLabel}
          size="lg"
          haptic
          loading={saving}
          disabled={!date}
          style={styles.confirm}
          onPress={() => void submit()}
        />
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.fields}>
        <DateField
          label="Data"
          required
          disabled={saving}
          error={date ? undefined : 'Obrigatório'}
          value={date}
          onChange={(next) => setValues({ ...values, date: next })}
        />
        <SelectField
          label="Conta"
          placeholder="Manter a conta do lançamento"
          disabled={saving}
          value={values.accountId}
          options={
            accounts.data
              ? accountOptions(accounts.data, accountId)
              : account
                ? [{ value: account.id, label: account.name }]
                : []
          }
          onChange={(next) => setValues({ ...values, accountId: next })}
        />
        {entry && files && (
          <Field label="Anexos do lançamento">
            <EntryAttachments
              entryId={entry.id}
              files={files}
              canEdit={!saving}
              addLabel="Adicionar comprovante"
            />
          </Field>
        )}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  // O respiro do fim deixa inteira a sombra do último botão.
  fields: { gap: space.xl, paddingHorizontal: space.lg, paddingBottom: space.md },
  confirm: { flex: 1 },
});
