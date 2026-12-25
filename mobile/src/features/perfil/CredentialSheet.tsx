import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { Button } from '@/components/Button';
import { PasswordField, TextField } from '@/components/Field';
import { Sheet } from '@/components/Sheet';
import { useToast } from '@/components/Toast';
import { ApiError } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { haptics } from '@/lib/haptics';
import { ProviderError } from '@/lib/sign-in';
import { space } from '@/theme';
import { recoverPassword } from './recoverPassword';

/** Como a pessoa confirma que é ela: a senha ou, na conta que não tem uma, o e-mail digitado. */
const FIELDS = {
  password: { path: 'password', missing: 'Informe sua senha atual.' },
  email: { path: 'confirmEmail', missing: 'Digite o e-mail da sua conta para confirmar.' },
} as const;

/** Confirmação de identidade antes de conectar ou desconectar uma conta e de excluir a própria. */
export function CredentialSheet({
  open,
  onClose,
  title,
  description,
  by = 'password',
  confirmLabel,
  danger,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  by?: keyof typeof FIELDS;
  confirmLabel: string;
  danger?: boolean;
  /** Recebe o que foi digitado. `false` mantém a folha aberta (a pessoa desistiu na folha da Apple). */
  onConfirm: (value: string) => Promise<boolean | void>;
}) {
  const me = useMe();
  const toast = useToast();
  const [value, setValue] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(open);
  // Cada abertura começa em branco: a senha digitada não fica guardada na tela.
  if (open !== shown) {
    setShown(open);
    setValue('');
    setProblem('');
  }
  const field = FIELDS[by];

  const submit = async () => {
    if (busy) return;
    if (!value.trim()) {
      setProblem(field.missing);
      haptics.error();
      return;
    }
    setBusy(true);
    setProblem('');
    try {
      if ((await onConfirm(value)) !== false) onClose();
    } catch (error) {
      const reason = error instanceof ApiError ? error.fieldErrors[field.path] : undefined;
      if (reason) {
        setProblem(reason);
        haptics.error();
      } else toast.error(error instanceof ProviderError ? error.message : error);
    } finally {
      setBusy(false);
    }
  };

  const input = {
    required: true,
    autoFocus: true,
    value,
    onChangeText: (text: string) => {
      setValue(text);
      setProblem('');
    },
    error: problem,
    disabled: busy,
    returnKeyType: 'done',
    onSubmitEditing: () => void submit(),
  } as const;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      locked={busy}
      footer={
        <Button
          title={confirmLabel}
          size="lg"
          style={styles.confirm}
          variant={danger ? 'danger' : 'primary'}
          loading={busy}
          onPress={() => void submit()}
          testID="confirmar"
        />
      }
    >
      {/* Com o teclado aberto numa tela baixa, o campo rola, e o botão continua logo acima do teclado. */}
      <ScrollView keyboardShouldPersistTaps="handled" bounces={false} contentContainerStyle={styles.body}>
        {by === 'password' ? (
          <PasswordField
            {...input}
            label="Senha atual"
            extra={
              <Button
                title="Não sei minha senha"
                variant="neutral"
                size="sm"
                disabled={busy}
                onPress={() => {
                  onClose();
                  void recoverPassword(me.user.email);
                }}
              />
            }
            testID="senha-atual"
          />
        ) : (
          <TextField
            {...input}
            label="Digite o e-mail da sua conta para confirmar"
            placeholder={me.user.email}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            testID="email-de-confirmacao"
          />
        )}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: space.lg, paddingTop: space.sm },
  confirm: { flex: 1 },
});
