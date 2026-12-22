import { ACTIVITY_TYPE_LABEL, nationalHolidays, formatBRL } from '@orvya/shared';
import { tokenValues } from '@orvya/tokens';
import { ICON_PATHS } from '@orvya/ui/icon-paths';
import { masks } from '@orvya/ui/masks';
import { Text, View } from 'react-native';

export default function Index() {
  return (
    <View style={{ backgroundColor: tokenValues['identity-primary'] }}>
      <Text>
        {ACTIVITY_TYPE_LABEL.DEADLINE} {nationalHolidays(2026).length} {formatBRL(1234.5)}{' '}
        {Object.keys(ICON_PATHS).length} {masks.cpf('12345678909')}
      </Text>
    </View>
  );
}
