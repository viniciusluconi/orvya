import { useQuery } from '@tanstack/react-query';
import { router, Stack } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { TextArea } from '@/components/Field';
import { Icon, type IconName } from '@/components/Icon';
import { MainAction } from '@/components/KeyboardScroll';
import { SkeletonCards } from '@/components/Loading';
import { ScrollScreen } from '@/components/Screen';
import { Banner, EmptyState, QueryView } from '@/components/States';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api, ApiError } from '@/lib/api';
import { useAuth, useAuthState, useMe, viewOf } from '@/lib/auth';
import { SITE_LINKS } from '@/lib/config';
import { date } from '@/lib/format';
import { lastLogin } from '@/lib/last-login';
import { openExternalLink } from '@/lib/links';
import { goBack } from '@/lib/navigation';
import { storage } from '@/lib/storage';
import { colors, space } from '@/theme';
import { CredentialSheet } from './CredentialSheet';

/**
 * O que acontece com esta conta (GET /me/account-deletion):
 * - `IMMEDIATE`: sai na hora;
 * - `REQUEST`: titular de escritório; a equipe do Orvya combina o destino dos dados e conclui em até 15 dias;
 * - `BLOCKED`: único administrador ou coordenador de um escritório, ou conta da equipe do Orvya.
 */
interface Preview {
  mode: 'IMMEDIATE' | 'REQUEST' | 'BLOCKED';
  reasons: { code: string; message: string; tenantId?: string }[];
  ownedOffices: { id: string; name: string }[];
  requiresPassword: boolean;
}

/** O servidor não diz se já há um pedido aberto: o aparelho lembra a data do último. */
const REQUESTED = 'pedido-de-exclusao';
interface Requested {
  userId: string;
  at: string;
}

const SUPPORT = 'suporte@orvya.net';

/** Excluir a própria conta, exigência da App Store. Também abre de fora do app, na conta sem escritório liberado. */
export function DeleteAccountScreen() {
  const query = useQuery({
    queryKey: ['me', 'account-deletion'],
    queryFn: ({ signal }) => api.get<Preview>('/me/account-deletion', undefined, { signal }),
    staleTime: 0,
  });
  const [requested, setRequested] = useState(false);
  return (
    <>
      <Stack.Screen options={{ title: 'Excluir minha conta' }} />
      {requested ? (
        <Received />
      ) : (
        <ScrollScreen onRefresh={() => query.refetch()} gap={space.xl}>
          <QueryView query={query} loading={<SkeletonCards cards={2} />}>
            {(preview) =>
              preview.mode === 'BLOCKED' ? (
                <Blocked reasons={preview.reasons} />
              ) : (
                <Confirmation
                  preview={preview}
                  onRequested={() => setRequested(true)}
                  onChanged={() => void query.refetch()}
                />
              )
            }
          </QueryView>
        </ScrollScreen>
      )}
    </>
  );
}

function Blocked({ reasons }: { reasons: Preview['reasons'] }) {
  const me = useMe();
  const toast = useToast();
  const inApp = viewOf(useAuthState()) === 'app';
  const canFix =
    inApp && !!me.membership?.isAdmin && reasons.some((reason) => reason.tenantId === me.tenant?.id);
  // Fora do app (escritório suspenso, por exemplo) não há a tela de suporte: vai por e-mail.
  const contact = () => {
    if (inApp) router.push('/suporte');
    else
      openExternalLink(`mailto:${SUPPORT}`).catch(() =>
        toast.info(`Escreva para ${SUPPORT}.`, { description: 'Não há um app de e-mail configurado aqui.' }),
      );
  };
  return (
    <>
      <EmptyState illustration="lock" title="Ainda não é possível excluir a conta" compact />
      {reasons.map((reason) => (
        <Banner key={`${reason.code} ${reason.tenantId}`} tone="warning">
          {reason.message}
        </Banner>
      ))}
      {canFix && (
        <Button
          title="Abrir Usuários e acessos"
          size="lg"
          block
          onPress={() => router.push('/configuracoes/usuarios')}
        />
      )}
      <Button title="Falar com o suporte" size="lg" block variant="neutral" onPress={contact} />
    </>
  );
}

function Confirmation({
  preview,
  onRequested,
  onChanged,
}: {
  preview: Preview;
  onRequested: () => void;
  /** A situação mudou no servidor entre a abertura da tela e a confirmação. */
  onChanged: () => void;
}) {
  const me = useMe();
  const { forget } = useAuth();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const { apple, google, email, id: userId } = me.user;
  const immediate = preview.mode === 'IMMEDIATE';
  const offices = preview.ownedOffices.map((office) => office.name).join(', ');
  const previous = storage.get<Requested>(REQUESTED);
  const accounts = [apple && 'o seu ID Apple', google && 'a sua conta Google'].filter(Boolean).join(' e ');

  const run = async (value: string) => {
    let status: 'DELETED' | 'REQUESTED';
    try {
      ({ status } = await api.post<{ status: 'DELETED' | 'REQUESTED' }>('/me/account-deletion', {
        ...(preview.requiresPassword ? { password: value } : { confirmEmail: value }),
        reason: reason.trim() || undefined,
      }));
    } catch (error) {
      // Deixou de ser possível (virou o único administrador, por exemplo): a tela mostra a situação nova.
      if (error instanceof ApiError && !error.details?.fieldErrors && error.status !== 429) onChanged();
      throw error;
    }
    if (status === 'REQUESTED') {
      storage.set(REQUESTED, { userId, at: new Date().toISOString() } satisfies Requested);
      onRequested();
      return;
    }
    lastLogin.forget();
    storage.remove(REQUESTED);
    await forget();
    toast.success('Sua conta foi excluída.');
  };

  return (
    <>
      {!immediate && previous?.userId === userId && (
        <Banner tone="info" title={`Pedido enviado em ${date(previous.at)}`}>
          Sua conta continua ativa até a conclusão. Se precisar, envie o pedido de novo.
        </Banner>
      )}
      <Text variant="reading">
        {immediate
          ? 'Sua conta será excluída agora e você sairá de todos os aparelhos. Esta ação não pode ser desfeita.'
          : `Você é titular de ${offices}. Antes de excluir, nossa equipe confirma com você o destino dos dados do escritório: exportação, transferência para outra pessoa ou encerramento. A exclusão é concluída em até 15 dias.`}
      </Text>
      <Topic icon="trash-alt" title="O que é excluído">
        <Item>Seu nome, e-mail, celular, foto e senha.</Item>
        <Item>Seus acessos em todos os aparelhos e suas notificações.</Item>
        <Item>Seus vínculos com os escritórios.</Item>
        {!!accounts && <Item>{`A conexão com ${accounts}.`}</Item>}
      </Topic>
      {immediate ? (
        <Topic icon="building" title="O que continua com o escritório">
          <Item>Processos, atividades e documentos.</Item>
          {me.sessionKind === 'APP' && (
            <Item>O que estava sob sua responsabilidade, que passa a um administrador.</Item>
          )}
        </Topic>
      ) : (
        <Topic icon="calendar-check" title="Como funciona">
          <Item>Nossa equipe fala com você sobre os dados do escritório.</Item>
          <Item>Até a conclusão, sua conta continua ativa.</Item>
        </Topic>
      )}
      <Topic icon="envelope" title="Confirmação">
        <Item>{`Você receberá a confirmação em ${email}.`}</Item>
        <Item>
          Registros que a lei manda guardar seguem a{' '}
          <Text
            style={styles.link}
            accessibilityRole="link"
            onPress={() => void openExternalLink(SITE_LINKS.privacy)}
          >
            Política de Privacidade
          </Text>
          .
        </Item>
      </Topic>
      <TextArea
        label="Motivo (opcional)"
        value={reason}
        onChangeText={setReason}
        maxLength={500}
        testID="motivo"
      />
      <MainAction>
        <Button
          title={immediate ? 'Continuar' : 'Pedir exclusão da conta'}
          variant="danger"
          size="lg"
          block
          onPress={() => setConfirming(true)}
          testID="continuar"
        />
      </MainAction>
      <CredentialSheet
        open={confirming}
        onClose={() => setConfirming(false)}
        title={immediate ? 'Excluir minha conta' : 'Pedir exclusão da conta'}
        description={
          immediate
            ? 'Confirme que é você. A exclusão é imediata e não pode ser desfeita.'
            : 'Confirme que é você para enviar o pedido.'
        }
        by={preview.requiresPassword ? 'password' : 'email'}
        confirmLabel={immediate ? 'Excluir minha conta' : 'Enviar pedido'}
        danger
        onConfirm={run}
      />
    </>
  );
}

function Received() {
  const me = useMe();
  return (
    <ScrollScreen>
      <EmptyState
        illustration="inbox"
        title="Pedido recebido"
        description={`Enviamos a confirmação para ${me.user.email}. Sua conta continua ativa até a conclusão.`}
        action={{ label: 'Entendi', onPress: goBack }}
      />
    </ScrollScreen>
  );
}

function Topic({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  return (
    <View style={styles.topic}>
      <View style={styles.topicTitle}>
        <Icon name={icon} size={20} color={colors.muted} />
        <Text variant="heading" accessibilityRole="header">
          {title}
        </Text>
      </View>
      {children}
    </View>
  );
}

function Item({ children }: { children: ReactNode }) {
  return (
    <View style={styles.item}>
      <View style={styles.bullet} />
      <Text style={styles.itemText}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  topic: { gap: space.sm },
  topicTitle: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  item: { flexDirection: 'row', gap: space.md, paddingLeft: space.sm },
  bullet: { width: 4, height: 4, marginTop: 8, borderRadius: 2, backgroundColor: colors.muted },
  itemText: { flex: 1 },
  link: { textDecorationLine: 'underline', color: colors.muted },
});
