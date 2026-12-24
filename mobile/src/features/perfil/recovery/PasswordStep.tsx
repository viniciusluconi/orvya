import { Redirect, router } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { passwordProblem } from '@orvya/shared';
import { Button } from '@/components/Button';
import { PasswordField, type TextInputRef } from '@/components/Field';
import { Icon } from '@/components/Icon';
import { MainAction } from '@/components/KeyboardScroll';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/errors';
import { haptics } from '@/lib/haptics';
import { colors, radius, space } from '@/theme';
import { PASSWORD_TIPS } from './passwordTips';
import { useRecovery, type ResetRequest } from './RecoveryLayout';
import { Highlight, RecoveryStep } from './RecoveryStep';

/** 3: a nova senha. O servidor confere o código junto: código recusado volta à tela dele, sem perder a senha digitada. */
export function PasswordStep() {
  const { request } = useRecovery();
  return request ? <NewPassword request={request} /> : <Redirect href="/recuperar-senha" />;
}

function NewPassword({ request }: { request: ResetRequest }) {
  const { account, code, password, confirmation, set } = useRecovery();
  const { forget } = useAuth();
  const toast = useToast();
  const [problems, setProblems] = useState<{ password?: string; confirmation?: string }>({});
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const confirmationInput = useRef<TextInputRef>(null);

  const change = (patch: { password?: string; confirmation?: string }) => {
    set(patch);
    setProblems({});
  };

  const submit = async () => {
    if (busy) return;
    const weak = passwordProblem(password);
    const different = confirmation !== password;
    if (weak || different) {
      setProblems(weak ? { password: weak } : { confirmation: 'As senhas não conferem.' });
      haptics.error();
      return;
    }
    setBusy(true);
    setFailure('');
    try {
      await api.post('/auth/reset-password/code', { token: request.token, code, password });
    } catch (error) {
      setBusy(false);
      haptics.error();
      if (error instanceof ApiError && error.code.startsWith('RESET_CODE_')) {
        set({ codeProblem: error.message });
        router.back();
      } else if (error instanceof ApiError && error.fieldErrors.password)
        setProblems({ password: error.fieldErrors.password });
      else setFailure(errorMessage(error));
      return;
    }
    // A troca encerra todos os acessos da conta no servidor, inclusive o deste aparelho.
    if (account) await forget();
    toast.success('Senha redefinida. Entre com a nova senha.');
    router.dismissTo({ pathname: '/entrar', params: { email: request.email } });
  };

  return (
    <RecoveryStep
      step={3}
      title="Criar nova senha"
      description={
        <>
          Escolha a nova senha de <Highlight>{request.email}</Highlight>.
        </>
      }
    >
      <View style={styles.form}>
        <PasswordField
          label="Nova senha"
          required
          autoFocus
          value={password}
          onChangeText={(text) => change({ password: text })}
          error={problems.password}
          hint="Use pelo menos 6 caracteres."
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="next"
          submitBehavior="submit"
          disabled={busy}
          onSubmitEditing={() => confirmationInput.current?.focus()}
          testID="nova-senha"
        />
        <PasswordTips value={password} />
        <PasswordField
          label="Confirmar senha"
          required
          inputRef={confirmationInput}
          value={confirmation}
          onChangeText={(text) => change({ confirmation: text })}
          error={problems.confirmation}
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="go"
          disabled={busy}
          onSubmitEditing={() => void submit()}
          testID="confirmar-senha"
        />
        {!!failure && <Banner tone="danger">{failure}</Banner>}
        <MainAction>
          <Button
            title="Salvar nova senha"
            size="lg"
            block
            haptic
            loading={busy}
            onPress={() => void submit()}
          />
        </MainAction>
        <Button
          title="Voltar ao código"
          variant="neutral"
          hug
          disabled={busy}
          onPress={() => router.back()}
        />
      </View>
    </RecoveryStep>
  );
}

/** Dicas que ficam verdes conforme a senha ganha força. */
function PasswordTips({ value }: { value: string }) {
  return (
    <View style={styles.tips}>
      <Text variant="small" tone="muted">
        Para deixar a senha mais forte, combine:
      </Text>
      <View style={styles.tipRow}>
        {PASSWORD_TIPS.map(({ label, met }) => {
          const done = met(value);
          return (
            <View
              key={label}
              accessible
              accessibilityLabel={`${label} (${done ? 'atendido' : 'pendente'})`}
              style={[styles.tip, done && styles.tipDone]}
            >
              <Icon name="check" size="small" color={done ? colors.success : colors.subtle} />
              <Text variant="small" tone={done ? 'success' : 'default'}>
                {label}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.xl },
  tips: { gap: space.sm },
  tipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm - 2 },
  tip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    backgroundColor: colors.neutral,
  },
  tipDone: { backgroundColor: colors.successSoft },
});
