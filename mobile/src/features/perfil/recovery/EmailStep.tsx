import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { email as emailSchema } from '@orvya/shared';
import { Button } from '@/components/Button';
import { TextField, type TextInputRef } from '@/components/Field';
import { MainAction } from '@/components/KeyboardScroll';
import { useToast } from '@/components/Toast';
import { haptics } from '@/lib/haptics';
import { space } from '@/theme';
import { useRecovery } from './RecoveryLayout';
import { RecoveryStep } from './RecoveryStep';
import { requestReset } from './request';

const CODE = '/recuperar-senha/codigo';

/** 1: o e-mail da conta, já preenchido com o da tela de entrada ou o da conta aberta. */
export function EmailStep() {
  const { email: arrived } = useLocalSearchParams<{ email?: string }>();
  const { account, request, set } = useRecovery();
  const toast = useToast();
  const [value, setValue] = useState(account ?? arrived ?? '');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<TextInputRef>(null);

  const submit = async () => {
    if (busy) return;
    const parsed = emailSchema.safeParse(value);
    if (!parsed.success) {
      setProblem(value.trim() ? 'Confira o e-mail digitado.' : 'Informe o e-mail da sua conta.');
      haptics.error();
      input.current?.focus();
      return;
    }
    // Quem voltou só para conferir o endereço segue com o código já enviado: outro pedido só sai depois de um minuto.
    if (request?.email === parsed.data && Date.parse(request.resendAt) > Date.now()) {
      router.push(CODE);
      return;
    }
    setBusy(true);
    try {
      set({ request: await requestReset(parsed.data), code: '', codeProblem: '' });
      router.push(CODE);
    } catch (error) {
      toast.error(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <RecoveryStep
      step={1}
      title={account ? 'Vamos criar uma nova senha' : 'Vamos recuperar o seu acesso'}
      description={
        account
          ? 'Enviaremos ao e-mail da sua conta um código e um link para criar a nova senha.'
          : 'Informe o e-mail da conta. Enviamos para ele um código e um link para criar uma nova senha.'
      }
    >
      <View style={styles.form}>
        <TextField
          label="E-mail"
          required
          inputRef={input}
          value={value}
          onChangeText={(text) => {
            setValue(text);
            setProblem('');
          }}
          error={problem}
          placeholder="voce@escritorio.com.br"
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="emailAddress"
          autoFocus={!value}
          returnKeyType="send"
          submitBehavior="submit"
          disabled={busy || !!account}
          onSubmitEditing={() => void submit()}
          testID="email-da-conta"
        />
        <MainAction>
          <Button
            title="Enviar código por e-mail"
            size="lg"
            block
            haptic
            loading={busy}
            onPress={() => void submit()}
          />
        </MainAction>
        {!account && (
          <Button
            title="Voltar ao login"
            variant="neutral"
            hug
            disabled={busy}
            onPress={() => router.dismissTo('/entrar')}
          />
        )}
      </View>
    </RecoveryStep>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.xl },
});
