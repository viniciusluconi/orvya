import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { masks } from '@orvya/ui/masks';
import { GoogleMark } from '@/components/Logo';
import { MenuGroup } from '@/components/Row';
import { useToast } from '@/components/Toast';
import { SYSTEM, THIS_DEVICE } from '@/lib/device';
import { api, ApiError } from '@/lib/api';
import { useAuth, useMe } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { appleSignInAvailable, requestAppleCredential } from '@/lib/sign-in';
import { AccessRow } from './AccessRow';
import { AppleMark } from './AppleMark';
import { CredentialSheet } from './CredentialSheet';
import { recoverPassword } from './recoverPassword';

type Operation = 'link-apple' | 'unlink-apple' | 'unlink-google';

/** Textos do web para cada conexão, com "acessos" no lugar de "sessões". */
const OPERATIONS: Record<
  Operation,
  { title: string; description: string; confirmLabel: string; danger?: boolean; done: string }
> = {
  'link-apple': {
    title: 'Conectar ID Apple',
    description: 'Confirme sua senha e entre com seu ID Apple. Os outros acessos serão encerrados.',
    confirmLabel: 'Continuar com a Apple',
    done: 'ID Apple conectado. Os outros acessos foram encerrados.',
  },
  'unlink-apple': {
    title: 'Desconectar ID Apple',
    description:
      SYSTEM === 'iOS'
        ? `Confirme sua senha. Depois, não será mais possível entrar com a Apple, nem no ${THIS_DEVICE}.`
        : 'Confirme sua senha. Depois, não será mais possível entrar com a Apple.',
    confirmLabel: 'Desconectar',
    danger: true,
    done: 'ID Apple desconectado.',
  },
  'unlink-google': {
    title: 'Desconectar conta Google',
    description: 'Confirme sua senha. Depois, o login será só por e-mail e senha.',
    confirmLabel: 'Desconectar',
    danger: true,
    done: 'Conta Google desconectada.',
  },
};

/** Nome, contato, senha e contas conectadas: o cartão "Contato e acesso" do web, uma linha por dado. */
export function AccessGroup() {
  const me = useMe();
  const { user } = me;
  const { refresh } = useAuth();
  const toast = useToast();
  const [operation, setOperation] = useState<Operation>('unlink-apple');
  const [confirming, setConfirming] = useState(false);
  const { data: appleAvailable } = useQuery({
    queryKey: ['me', 'apple-available'],
    queryFn: appleSignInAvailable,
    staleTime: Infinity,
  });

  const open = (next: Operation) => {
    // Conectar e desconectar pedem a senha: quem entrou só com o Google define uma antes.
    if (!user.hasPassword) {
      void recoverPassword(
        user.email,
        'Defina uma senha antes',
        'Conectar e desconectar contas pede a sua senha, e a sua conta ainda não tem uma.',
      );
      return;
    }
    setOperation(next);
    setConfirming(true);
  };

  const run = async (password: string) => {
    try {
      if (operation === 'link-apple') {
        const credential = await requestAppleCredential();
        if (!credential) return false;
        await api.post('/auth/apple/link', {
          identityToken: credential.identityToken,
          authorizationCode: credential.authorizationCode ?? undefined,
          password,
        });
      } else await api.del(`/auth/${operation === 'unlink-apple' ? 'apple' : 'google'}/link`, { password });
    } catch (error) {
      // A conexão mudou em outro aparelho: a linha se atualiza e a pessoa confere antes de repetir.
      if (error instanceof ApiError && error.code.endsWith('_LINK_CHANGED')) {
        await refresh();
        toast.warning('A conta conectada mudou. Confira e tente de novo.');
        return;
      }
      throw error;
    }
    await refresh();
    toast.success(OPERATIONS[operation].done);
  };

  const { apple, google } = user;
  const { done: _done, ...texts } = OPERATIONS[operation];
  return (
    <>
      <MenuGroup title="Contato e acesso">
        <AccessRow
          icon="circle-user"
          label="Nome"
          value={user.name}
          action="Alterar"
          onPress={() => router.push('/perfil/nome')}
        />
        <AccessRow
          icon="envelope"
          label="E-mail"
          value={user.email}
          hint="Para alterar, procure o suporte."
        />
        <AccessRow
          icon="mobile"
          label="Celular"
          value={user.phone ? masks.phone(user.phone) : 'Não informado'}
          empty={!user.phone}
          action={user.phone ? 'Alterar' : 'Informar'}
          onPress={() => router.push('/perfil/celular')}
        />
        {user.hasPassword ? (
          <AccessRow
            icon="key"
            label="Senha"
            value="••••••••"
            spokenValue="Definida"
            hint="Ao alterar, os outros acessos são encerrados."
            action="Alterar"
            onPress={() => router.push('/perfil/senha')}
            last={!google && !apple && !appleAvailable}
          />
        ) : (
          <AccessRow
            icon="key"
            label="Senha"
            value="Não definida"
            empty
            hint="Crie uma para entrar também com e-mail e senha."
            action="Definir"
            onPress={() => void recoverPassword(user.email, 'Definir senha')}
            last={!google && !apple && !appleAvailable}
          />
        )}
        {google && (
          <AccessRow
            logo={<GoogleMark size={18} />}
            label="Conta Google"
            value={google.email ?? 'Conectada'}
            hint={google.linkedAt ? `Conectada em ${dateTime(google.linkedAt)}` : undefined}
            action="Desconectar"
            onPress={() => open('unlink-google')}
            last={!apple && !appleAvailable}
          />
        )}
        {(apple || appleAvailable) && (
          <AccessRow
            logo={<AppleMark size={18} />}
            label="ID Apple"
            value={apple ? (apple.email ?? 'Conectado') : 'Não conectado'}
            empty={!apple}
            hint={
              !apple
                ? `Entre no Orvya com a Apple, no navegador e no ${THIS_DEVICE}.`
                : apple.linkedAt
                  ? `Conectado em ${dateTime(apple.linkedAt)}`
                  : undefined
            }
            action={apple ? 'Desconectar' : 'Conectar'}
            onPress={() => open(apple ? 'unlink-apple' : 'link-apple')}
            last
          />
        )}
      </MenuGroup>
      <CredentialSheet open={confirming} onClose={() => setConfirming(false)} onConfirm={run} {...texts} />
    </>
  );
}
