import { router, Stack } from 'expo-router';
import { createContext, useContext, useState } from 'react';
import type { PasswordResetChallenge } from '@orvya/shared';
import { IconButton } from '@/components/Button';
import { stackHeaderOptions } from '@/components/Header';
import { useAuthState } from '@/lib/auth';
import { colors } from '@/theme';

export interface ResetRequest extends PasswordResetChallenge {
  email: string;
}

interface Recovery {
  /** E-mail da conta aberta: quem já entrou só recupera a própria senha. Vazio na tela de entrada. */
  account: string | null;
  request: ResetRequest | null;
  code: string;
  /** Recusa do código, descoberta só ao salvar a senha: o servidor confere os dois juntos. */
  codeProblem: string;
  password: string;
  confirmation: string;
  set: (patch: Partial<Omit<Recovery, 'account' | 'set'>>) => void;
}

const RecoveryContext = createContext<Recovery | null>(null);

export function useRecovery(): Recovery {
  const recovery = useContext(RecoveryContext);
  if (!recovery) throw new Error('useRecovery fora da recuperação de senha');
  return recovery;
}

/**
 * Recuperar a senha em três telas, como no web: o e-mail, o código de seis números e a nova senha. O pedido, o código e a
 * senha digitada vivem só aqui, na memória, e somem ao sair do fluxo.
 */
export function RecoveryLayout() {
  const auth = useAuthState();
  // A conta fica fixa desde a abertura: no fim do fluxo a sessão termina, e a tela não pode mudar no meio.
  const [account] = useState(() => (auth.status === 'signedIn' ? auth.me.user.email : null));
  const [state, setState] = useState<Omit<Recovery, 'account' | 'set'>>({
    request: null,
    code: '',
    codeProblem: '',
    password: '',
    confirmation: '',
  });
  const set: Recovery['set'] = (patch) => setState((current) => ({ ...current, ...patch }));
  const leave = () => (router.canGoBack() ? router.back() : router.replace(account ? '/inicio' : '/entrar'));
  return (
    <RecoveryContext value={{ ...state, account, set }}>
      <Stack screenOptions={{ ...stackHeaderOptions, title: 'Recuperar senha' }}>
        <Stack.Screen
          name="index"
          options={{
            // Primeira tela de uma pilha dentro de outra: o iPhone não desenha o botão de voltar sozinho.
            headerLeft: () => (
              <IconButton
                icon="angle-left"
                label="Voltar"
                color={colors.primary}
                iconSize={26}
                onPress={leave}
              />
            ),
          }}
        />
      </Stack>
    </RecoveryContext>
  );
}
