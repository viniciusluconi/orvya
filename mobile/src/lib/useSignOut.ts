import { useCallback } from 'react';
import { useAuth } from './auth';
import { confirm } from './dialogs';
import { isOffline, isStale } from './errors';

/** Sair, com confirmação. Se o servidor não responder ou recusar, oferece encerrar só neste aparelho. */
export function useSignOut() {
  const { signOut, forget } = useAuth();
  return useCallback(async () => {
    if (!(await confirm({ title: 'Sair do Orvya?', confirmLabel: 'Sair', destructive: true }))) return;
    try {
      await signOut();
    } catch (error) {
      if (isStale(error)) return;
      const leave = await confirm({
        title: isOffline(error) ? 'Você está sem conexão' : 'O servidor não confirmou a saída',
        message:
          'Dá para sair só neste aparelho agora. O acesso continua na lista da sua conta, em Meu perfil › Acessos, até ser encerrado ou vencer.',
        confirmLabel: 'Sair mesmo assim',
        destructive: true,
      });
      if (leave) await forget();
    }
  }, [forget, signOut]);
}
