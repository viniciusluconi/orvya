import { ScrollView, StyleSheet, View } from 'react-native';
import { Checkbox, RadioGroup } from '@/components/Field';
import { MenuGroup, SwitchRow } from '@/components/Row';
import { Sheet } from '@/components/Sheet';
import { Text } from '@/components/Text';
import { space } from '@/theme';
import { phoneBlocked, phoneEnabled, type Notice, type NotificationPrefs } from './notices';

/** Como receber um aviso: e-mail, área de notificações e celular. Cada toque já grava. */
export function NoticeSheet({
  notice,
  prefs,
  open,
  onClose,
  onChange,
}: {
  notice: Notice;
  prefs: NotificationPrefs;
  open: boolean;
  onClose: () => void;
  onChange: (change: NotificationPrefs) => void;
}) {
  const { push } = notice;
  const blocked = !!push && phoneBlocked(prefs, push);
  return (
    <Sheet open={open} onClose={onClose} title={notice.label} description={notice.hint}>
      <ScrollView contentContainerStyle={styles.body} bounces={false}>
        <RadioGroup
          value={notice.read(prefs)}
          options={notice.options}
          onChange={(value) => onChange(notice.write(value))}
        />
        {notice.key === 'movements' && (
          <View style={styles.scope}>
            <Text tone="muted">Além dos meus processos, incluir:</Text>
            <Checkbox
              label="Processos que sou envolvido"
              checked={!!prefs.movementsScope?.involved}
              onChange={(involved) => onChange({ movementsScope: { involved } })}
            />
            <Checkbox
              label="Todos os processos públicos do escritório"
              checked={!!prefs.movementsScope?.allPublic}
              onChange={(allPublic) => onChange({ movementsScope: { allPublic } })}
            />
          </View>
        )}
        {push && (
          <MenuGroup>
            <SwitchRow
              label="Receber no celular"
              description={
                blocked
                  ? 'Ligue a área de notificações para receber no celular.'
                  : 'Chega mesmo com o app fechado.'
              }
              value={phoneEnabled(prefs, push)}
              disabled={blocked}
              last
              onChange={(value) => onChange({ push: Object.fromEntries(push.map((key) => [key, value])) })}
            />
          </MenuGroup>
        )}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xxl, paddingHorizontal: space.lg, paddingVertical: space.sm },
  scope: { gap: space.md },
});
