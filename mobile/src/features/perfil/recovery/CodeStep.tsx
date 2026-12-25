import { Redirect, router } from 'expo-router';
import { useRef, useState } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { Button, ButtonRow } from '@/components/Button';
import type { TextInputRef } from '@/components/Field';
import { MainAction } from '@/components/KeyboardScroll';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { haptics } from '@/lib/haptics';
import { space } from '@/theme';
import { CODE_LENGTH, CodeField } from './CodeField';
import { useRecovery, type ResetRequest } from './RecoveryLayout';
import { Highlight, RecoveryStep } from './RecoveryStep';
import { requestReset } from './request';
import { useCodeTimer } from './useCodeTimer';

const RESENT = 'Pedimos um novo código. Ele chega em instantes.';

/** 2: o código de seis números; pedir outro ou corrigir o endereço. */
export function CodeStep() {
  const { request } = useRecovery();
  return request ? <Code request={request} /> : <Redirect href="/recuperar-senha" />;
}

function Code({ request }: { request: ResetRequest }) {
  const { account, code, codeProblem, set } = useRecovery();
  const toast = useToast();
  const { wait, expired } = useCodeTimer(request.resendAt, request.expiresAt);
  const [missing, setMissing] = useState('');
  const [notice, setNotice] = useState('');
  const [resending, setResending] = useState(false);
  const input = useRef<TextInputRef>(null);

  const next = (typed: string) => {
    if (expired) return;
    if (typed.length === CODE_LENGTH) {
      router.push('/recuperar-senha/nova-senha');
      return;
    }
    setMissing('Digite os seis números do código.');
    haptics.error();
    input.current?.focus();
  };

  const change = (typed: string) => {
    set({ code: typed, codeProblem: '' });
    setMissing('');
    if (typed.length === CODE_LENGTH && typed !== code) next(typed);
  };

  const resend = async () => {
    if (resending) return;
    setResending(true);
    setNotice('');
    setMissing('');
    try {
      set({ request: await requestReset(request.email), code: '', codeProblem: '' });
      setNotice(RESENT);
      haptics.success();
      AccessibilityInfo.announceForAccessibility(RESENT);
    } catch (error) {
      toast.error(error);
    } finally {
      setResending(false);
    }
  };

  return (
    <RecoveryStep
      step={2}
      title="Digite o código"
      description={
        account ? (
          <>
            O código de seis dígitos e o link já estão a caminho de <Highlight>{request.email}</Highlight>.
            Confira também o spam.
          </>
        ) : (
          <>
            Se <Highlight>{request.email}</Highlight> tiver conta no Orvya, o código de seis dígitos e o link
            já estão a caminho. Confira também o spam.
          </>
        )
      }
    >
      <View style={styles.form}>
        <CodeField
          inputRef={input}
          value={code}
          onChange={change}
          disabled={resending}
          error={codeProblem || missing || undefined}
          hint={expired ? 'O código venceu. Peça outro abaixo.' : 'O código vale por 1 hora.'}
        />
        {!!notice && <Text tone="muted">{notice}</Text>}
        <MainAction>
          <Button title="Continuar" size="lg" block haptic disabled={expired} onPress={() => next(code)} />
        </MainAction>
        <ButtonRow style={styles.links}>
          <Button
            title={wait > 0 ? `Reenviar em ${wait} s` : 'Reenviar código'}
            variant="neutral"
            loading={resending}
            disabled={wait > 0}
            onPress={() => void resend()}
          />
          {!account && (
            <Button
              title="Corrigir e-mail"
              variant="neutral"
              disabled={resending}
              onPress={() => router.back()}
            />
          )}
        </ButtonRow>
      </View>
    </RecoveryStep>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.xl },
  links: { justifyContent: 'space-between' },
});
