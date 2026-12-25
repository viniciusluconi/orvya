import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import type { SystemClock } from './systemClock';

/** O relógio do Android, em 24 horas. Desistir não muda nada. */
export const openSystemClock = ({ value, zone, onChoose }: SystemClock) =>
  DateTimePickerAndroid.open({
    value,
    mode: 'time',
    is24Hour: true,
    timeZoneName: zone,
    positiveButton: { label: 'Aplicar' },
    negativeButton: { label: 'Cancelar' },
    onValueChange: (_event: unknown, next: Date) => onChoose(next),
  });
