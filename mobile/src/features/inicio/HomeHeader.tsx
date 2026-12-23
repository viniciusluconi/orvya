import { router, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { IconButton } from '@/components/Button';
import { TabHeader } from '@/components/Screen';
import { Text } from '@/components/Text';
import { useAddMenu, type AddKind } from '@/features/comum/addActions';
import { useMinute } from '@/features/notificacoes/useMinute';
import { useUnreadCount } from '@/features/notificacoes/useUnreadCount';
import { useMe } from '@/lib/auth';
import { plural } from '@/lib/format';
import { colors, radius } from '@/theme';
import { firstNameOf, greetingAt } from './rules';

/** O que o "Adicionar" do cabeçalho do web cria, na mesma ordem. */
const ADDABLE: AddKind[] = ['MATTER', 'CONSULTATION', 'TASK', 'EVENT', 'DEADLINE', 'HEARING', 'CONTACT'];

/** Saudação, busca, notificações e "Adicionar". */
export function HomeHeader() {
  const me = useMe();
  // Hora do aparelho: a saudação muda sozinha, inclusive quando o app volta à frente.
  const greeting = greetingAt(new Date(useMinute()).getHours());
  const add = useAddMenu(ADDABLE);
  return (
    <TabHeader
      title={`${greeting}, ${firstNameOf(me.user)}`}
      actions={
        <>
          <IconButton
            icon="search"
            label="Pesquisar no escritório"
            color={colors.text}
            onPress={() => router.push('/busca' as Href)}
          />
          <BellButton />
          {add.available && (
            <IconButton icon="plus" label="Adicionar" color={colors.text} onPress={add.open} />
          )}
        </>
      }
    />
  );
}

function BellButton() {
  const unread = useUnreadCount();
  return (
    <View>
      <IconButton
        icon="bell"
        label={unread ? `Notificações, ${plural(unread, 'não lida', 'não lidas')}` : 'Notificações'}
        color={colors.text}
        onPress={() => router.push('/notificacoes' as Href)}
      />
      {unread > 0 && (
        <View aria-hidden pointerEvents="none" style={styles.unread}>
          <Text variant="tiny" tone="inverse" maxFontSizeMultiplier={1}>
            {unread > 99 ? '99+' : String(unread)}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  unread: {
    position: 'absolute',
    top: 2,
    left: 20,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.badge,
    backgroundColor: colors.danger,
  },
});
