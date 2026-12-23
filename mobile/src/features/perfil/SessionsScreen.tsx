import { useQuery } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { SkeletonRows } from '@/components/Loading';
import { MenuGroup, Row } from '@/components/Row';
import { ScrollScreen } from '@/components/Screen';
import { QueryView } from '@/components/States';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { confirm } from '@/lib/dialogs';
import { isNotFound } from '@/lib/errors';
import { dateTime, plural, relative } from '@/lib/format';
import { colors, space } from '@/theme';
import { describeDevice } from './device';

/** Um acesso aberto da conta (GET /auth/sessions), do mais recente para o mais antigo. */
interface Access {
  id: string;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

/** Aparelhos e navegadores em que a conta está aberta. O deste aparelho termina em "Sair", não aqui. */
export function SessionsScreen() {
  const toast = useToast();
  const [ending, setEnding] = useState<string[]>([]);
  const query = useQuery({
    queryKey: ['auth', 'sessions'],
    queryFn: ({ signal }) => api.get<Access[]>('/auth/sessions', undefined, { signal }),
    staleTime: 0,
  });

  const end = async (accesses: Access[]) => {
    const [first] = accesses;
    const several = accesses.length > 1;
    const sure = await confirm({
      title: several ? 'Encerrar outros acessos' : 'Encerrar acesso',
      message: several
        ? `Encerrar ${plural(accesses.length, 'acesso', 'acessos')} em outros aparelhos? Será preciso entrar de novo em cada um.`
        : `${describeDevice(first.userAgent).name} sai do Orvya e será preciso entrar de novo.`,
      confirmLabel: 'Encerrar',
      destructive: true,
    });
    if (!sure) return;
    setEnding(accesses.map((access) => access.id));
    const id = toast.loading(several ? 'Encerrando os outros acessos…' : 'Encerrando acesso…');
    const results = await Promise.allSettled(
      accesses.map((access) => api.del(`/auth/sessions/${access.id}`)),
    );
    // Um acesso que não existe mais já tinha terminado: é o que a pessoa queria.
    const failures = results.flatMap((result) =>
      result.status === 'rejected' && !isNotFound(result.reason) ? [result.reason as unknown] : [],
    );
    await query.refetch();
    setEnding([]);
    if (!failures.length)
      toast.success(several ? 'Os outros acessos foram encerrados.' : 'Acesso encerrado.', { id });
    else if (failures.length === accesses.length) toast.error(failures[0], { id });
    else
      toast.warning(
        `${accesses.length - failures.length} de ${accesses.length} acessos encerrados; ${plural(failures.length, 'continua aberto', 'continuam abertos')}.`,
        { id },
      );
  };

  return (
    <>
      <Stack.Screen options={{ title: 'Acessos' }} />
      <ScrollScreen onRefresh={() => query.refetch()} gap={space.xl}>
        <Text variant="support" tone="muted">
          Encerre os acessos que você não reconhece e, depois, altere a sua senha.
        </Text>
        <QueryView query={query} loading={<SkeletonRows rows={3} />}>
          {(accesses) => {
            const own = accesses.filter((access) => access.current);
            const others = accesses.filter((access) => !access.current);
            return (
              <>
                <AccessList title="Este aparelho" accesses={own} />
                {others.length > 1 && (
                  <Button
                    title="Encerrar outros acessos"
                    icon="sign-out"
                    variant="dangerSoft"
                    size="lg"
                    block
                    disabled={ending.length > 0}
                    onPress={() => void end(others)}
                  />
                )}
                {others.length > 0 && (
                  <AccessList
                    title="Outros acessos"
                    accesses={others}
                    ending={ending}
                    onEnd={(access) => void end([access])}
                  />
                )}
              </>
            );
          }}
        </QueryView>
      </ScrollScreen>
    </>
  );
}

function AccessList({
  title,
  accesses,
  ending = [],
  onEnd,
}: {
  title: string;
  accesses: Access[];
  ending?: string[];
  onEnd?: (access: Access) => void;
}) {
  return (
    <MenuGroup title={title}>
      {accesses.map((access, index) => {
        const { name, icon } = describeDevice(access.userAgent);
        return (
          <Row
            key={access.id}
            last={index === accesses.length - 1}
            leading={
              <View style={styles.icon}>
                <Icon name={icon} size={18} color={colors.muted} />
              </View>
            }
            trailing={
              onEnd && (
                <Button
                  title="Encerrar"
                  variant="link"
                  size="sm"
                  accessibilityLabel={`Encerrar ${name}`}
                  loading={ending.includes(access.id)}
                  disabled={ending.length > 0}
                  onPress={() => onEnd(access)}
                />
              )
            }
            style={styles.row}
          >
            <Text variant="input">{name}</Text>
            <Text variant="small" tone="muted">
              {access.current ? 'Em uso agora' : `Último uso: ${relative(access.lastSeenAt)}`}
            </Text>
            <Text variant="small" tone="muted">{`Entrou em ${dateTime(access.createdAt)}`}</Text>
          </Row>
        );
      })}
    </MenuGroup>
  );
}

const styles = StyleSheet.create({
  row: { alignItems: 'center' },
  icon: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
    backgroundColor: colors.neutral,
  },
});
