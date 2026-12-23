import { router } from 'expo-router';
import { confirm } from '@/lib/dialogs';

/**
 * Cria uma senha pelo código do e-mail, com a sessão aberta: para quem entrou só com o Google ou a Apple, ou esqueceu a
 * atual. O servidor encerra todos os acessos ao salvar, por isso a pergunta vem antes.
 */
export async function recoverPassword(email: string, title = 'Criar uma nova senha', reason?: string) {
  const proceed = await confirm({
    title,
    message: [
      reason,
      `Enviaremos um código para ${email}. Ao salvar a nova senha, você sai de todos os aparelhos, inclusive deste.`,
    ]
      .filter(Boolean)
      .join(' '),
    confirmLabel: 'Continuar',
  });
  if (proceed) router.push({ pathname: '/recuperar-senha', params: { email } });
}
