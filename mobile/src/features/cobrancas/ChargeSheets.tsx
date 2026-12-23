import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { chargeResendSchema } from '@orvya/shared';
import { Button } from '@/components/Button';
import { MonthCalendar, useToday } from '@/components/Calendar';
import { TextArea, TextField } from '@/components/Field';
import { Sheet } from '@/components/Sheet';
import { monthOf } from '@/lib/calendar';
import { confirmDiscard } from '@/lib/dialogs';
import { addDaysIso, date } from '@/lib/format';
import { space } from '@/theme';

interface SheetProps {
  open: boolean;
  busy: boolean;
  onClose: () => void;
}

/** Novo vencimento, com o calendário já aberto na folha. */
export function DueDateSheet({
  open,
  busy,
  onClose,
  current,
  onSave,
}: SheetProps & { current: string | null; onSave: (dueDate: string) => void }) {
  const tomorrow = addDaysIso(useToday(), 1);
  const [value, setValue] = useState<string | null>(null);
  const [month, setMonth] = useState(monthOf(current && current > tomorrow ? current : tomorrow));
  return (
    <Sheet
      open={open}
      onClose={onClose}
      locked={busy}
      title="Alterar vencimento"
      description={`Vencimento atual: ${date(current)}. A nova data deve ser posterior a hoje.`}
      footer={
        <Button
          title={value ? `Salvar para ${date(value)}` : 'Escolha a data'}
          size="lg"
          haptic
          style={styles.fill}
          disabled={!value}
          loading={busy}
          onPress={() => value && onSave(value)}
        />
      }
    >
      <View style={styles.body}>
        <MonthCalendar
          value={value}
          month={month}
          onMonthChange={setMonth}
          onSelect={setValue}
          min={tomorrow}
        />
      </View>
    </Sheet>
  );
}

/** Reenvio da cobrança ou do carnê, com o e-mail do cliente já preenchido. */
export function EmailSheet({
  open,
  busy,
  onClose,
  initial,
  onSend,
}: SheetProps & { initial: string | null; onSend: (email: string) => void }) {
  const [email, setEmail] = useState(initial ?? '');
  const [error, setError] = useState<string | null>(null);
  const send = () => {
    const checked = chargeResendSchema.shape.email.safeParse(email);
    if (checked.success) onSend(checked.data);
    else setError(email.trim() ? 'E-mail inválido.' : 'Informe o e-mail.');
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      locked={busy}
      title="Enviar por e-mail"
      footer={<Button title="Enviar" size="lg" haptic style={styles.fill} loading={busy} onPress={send} />}
    >
      <View style={styles.body}>
        <TextField
          label="E-mail do destinatário"
          value={email}
          error={error}
          onChangeText={(next) => {
            setEmail(next);
            setError(null);
          }}
          keyboardType="email-address"
          textContentType="emailAddress"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="send"
          onSubmitEditing={send}
        />
      </View>
    </Sheet>
  );
}

const NOTE_LENGTH = 255;

export function NoteSheet({ open, busy, onClose, onSave }: SheetProps & { onSave: (text: string) => void }) {
  const [text, setText] = useState('');
  const close = async () => {
    if (text.trim() && !(await confirmDiscard())) return;
    onClose();
  };
  return (
    <Sheet
      open={open}
      onClose={() => void close()}
      locked={busy}
      title="Adicionar anotação"
      footer={
        <Button
          title="Salvar anotação"
          size="lg"
          haptic
          style={styles.fill}
          disabled={!text.trim()}
          loading={busy}
          onPress={() => onSave(text.trim())}
        />
      }
    >
      <View style={styles.body}>
        <TextArea
          label="Anotação"
          value={text}
          onChangeText={setText}
          maxLength={NOTE_LENGTH}
          hint={`Fica registrada no histórico da cobrança (${text.length} de ${NOTE_LENGTH} caracteres).`}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  body: { paddingHorizontal: space.lg },
});
