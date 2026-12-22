import { useCallback } from 'react';
import { useToast } from '@/components/Toast';
import { useAuth } from './auth';
import { confirm } from './dialogs';
import { isOffline } from './errors';

/** Sair, com confirmação. Sem internet, oferece encerrar só neste aparelho. */
export function useSignOut() {
  const { signOut, forget } = useAuth();
  const toast = useToast();
  return useCallback(async () => {
    if (!(await confirm({ title: 'Sair do Orvya?', confirmLabel: 'Sair', destructive: true }))) return;
    try {
      await signOut();
    } catch (error) {
      if (!isOffline(error)) {
        toast.error(error);
        return;
      }
      const leave = await confirm({
        title: 'Você está sem conexão',
        message:
          'Dá para sair só neste aparelho agora. O acesso termina sozinho no servidor depois de algumas horas.',
        confirmLabel: 'Sair mesmo assim',
        destructive: true,
      });
      if (leave) await forget();
    }
  }, [forget, signOut, toast]);
}
