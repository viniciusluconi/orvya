import 'react-native-gesture-handler/jestSetup';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { setTimeZone } from '@/lib/format';
import {
  DateField,
  DateRangeField,
  MonthField,
  TimeField,
  type DateFieldProps,
  type DateRange,
  type TimeFieldProps,
} from './DateFields';

jest.mock('react-native-worklets', () => jest.requireActual('react-native-worklets/src/mock'));
// A folha de verdade, com as animações já no fim: aqui interessa o que abre e o que fecha.
jest.mock('react-native-reanimated', () => {
  const { useState: useStable } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View, createAnimatedComponent: (component: unknown) => component },
    Easing: { bezier: () => undefined, in: () => undefined },
    ReduceMotion: { System: 'system' },
    interpolate: () => 0,
    useAnimatedStyle: () => ({}),
    useEvent: () => undefined,
    useSharedValue: (initial: number) => useStable({ get: () => initial, set: () => undefined })[0],
    withDelay: (_delay: number, value: number) => value,
    withSpring: (value: number) => value,
    withTiming: (_value: number, _config: unknown, onEnd?: (finished: boolean) => void) => onEnd?.(true),
  };
});
jest.mock('react-native-keyboard-controller', () =>
  jest.requireActual('react-native-keyboard-controller/jest'),
);
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.press(button(name));

beforeEach(() => {
  jest.useFakeTimers();
  // 22h do dia 22 em São Paulo; em UTC já é dia 23.
  jest.setSystemTime(new Date('2026-12-23T01:00:00Z'));
});
afterEach(() => {
  setTimeZone();
  jest.useRealTimers();
});

describe('DateField', () => {
  const setup = async (props: Partial<DateFieldProps> = {}) => {
    const onChange = jest.fn();
    function Example() {
      const [value, setValue] = useState(props.value ?? null);
      return (
        <DateField
          label="Vencimento"
          {...props}
          value={value}
          onChange={(next) => {
            onChange(next);
            setValue(next);
          }}
        />
      );
    }
    await render(<Example />);
    return onChange;
  };

  it('abre no mês de hoje, escolhe e mostra a data com o dia da semana', async () => {
    const onChange = await setup();
    expect(screen.getByText('Escolha a data')).toBeOnTheScreen();
    await press('Vencimento');
    expect(button('terça-feira, 22 de dezembro, hoje')).toBeOnTheScreen();
    await press('quinta-feira, 31 de dezembro');
    expect(onChange).toHaveBeenCalledWith('2026-12-31');
    expect(button('Vencimento')).toHaveAccessibilityValue({ text: '31/12/2026, quinta-feira' });
    expect(button('Vencimento')).toBeCollapsed();
  });

  it('abre no mês do valor', async () => {
    await setup({ value: '2028-02-29' });
    await press('Vencimento');
    expect(button('Fevereiro de 2028')).toBeOnTheScreen();
    expect(button('terça-feira, 29 de fevereiro')).toBeSelected();
  });

  it('oferece os atalhos de vencimento a partir de hoje no escritório', async () => {
    const onChange = await setup({ shortcuts: 'due' });
    for (const [title, iso] of [
      ['Hoje', '2026-12-22'],
      ['Amanhã', '2026-12-23'],
      ['Próxima segunda', '2026-12-28'],
    ]) {
      await press('Vencimento');
      await press(title);
      expect(onChange).toHaveBeenLastCalledWith(iso);
    }
  });

  it('respeita os limites também nos atalhos', async () => {
    const onChange = await setup({ shortcuts: 'due', min: '2026-12-23', max: '2026-12-26' });
    await press('Vencimento');
    expect(button('Hoje')).toBeDisabled();
    expect(button('Amanhã')).toBeEnabled();
    expect(button('Próxima segunda')).toBeDisabled();
    await press('domingo, 27 de dezembro');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('abre dentro dos limites quando hoje está fora deles', async () => {
    await setup({ min: '2027-03-10' });
    await press('Vencimento');
    expect(button('Março de 2027')).toBeOnTheScreen();
  });

  it('limpa só quando pode ficar vazio', async () => {
    const onChange = await setup({ value: '2026-12-22', clearable: true });
    await press('Limpar Vencimento');
    expect(onChange).toHaveBeenCalledWith(null);
    expect(screen.queryByRole('button', { name: 'Limpar Vencimento' })).not.toBeOnTheScreen();
  });

  it('não abre nem limpa quando desativado', async () => {
    await setup({ value: '2026-12-22', clearable: true, disabled: true });
    await press('Vencimento');
    expect(screen.queryByRole('button', { name: 'Mês anterior' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Limpar Vencimento' })).not.toBeOnTheScreen();
  });

  it('mostra o erro no lugar da dica', async () => {
    await setup({ error: 'Informe o vencimento.', hint: 'Dia do prazo.' });
    expect(screen.getByText('Informe o vencimento.')).toBeOnTheScreen();
    expect(screen.queryByText('Dia do prazo.')).not.toBeOnTheScreen();
  });
});

describe('TimeField', () => {
  const setup = async (props: Partial<TimeFieldProps> = {}) => {
    const onChange = jest.fn();
    await render(<TimeField label="Início" value={null} onChange={onChange} {...props} />);
    return onChange;
  };
  const wheel = () => screen.getByTestId('time-wheel');
  const spin = (iso: string) =>
    fireEvent(wheel(), 'onChange', { nativeEvent: { timestamp: Date.parse(iso), utcOffset: 0 } });

  it.each(['America/Sao_Paulo', 'Asia/Tokyo', 'America/New_York'])(
    'mantém a hora de relógio com o escritório em %s',
    async (zone) => {
      setTimeZone(zone);
      const onChange = await setup({ value: '14:35' });
      await press('Início');
      expect(wheel()).toHaveProp('timeZoneName', 'UTC');
      expect(wheel()).toHaveProp('date', Date.parse('2000-01-01T14:35:00Z'));
      await spin('2000-01-01T23:50:00Z');
      expect(onChange).not.toHaveBeenCalled();
      await press('Aplicar');
      expect(onChange).toHaveBeenCalledWith('23:50');
    },
  );

  it('começa na próxima hora cheia do escritório, ou no horário sugerido', async () => {
    const onChange = await setup();
    await press('Início');
    await press('Aplicar');
    expect(onChange).toHaveBeenLastCalledWith('23:00');
    await screen.rerender(<TimeField label="Início" value={null} startAt="09:00" onChange={onChange} />);
    await press('Início');
    await press('Aplicar');
    expect(onChange).toHaveBeenLastCalledWith('09:00');
  });

  it('não arredonda um horário fora do passo', async () => {
    const onChange = await setup({ value: '14:33', minuteInterval: 5 });
    await press('Início');
    expect(wheel()).toHaveProp('minuteInterval', 1);
    await press('Aplicar');
    expect(onChange).toHaveBeenCalledWith('14:33');
  });

  it('fechar sem aplicar não muda nada, e limpar esvazia', async () => {
    const onChange = await setup({ value: '14:30', clearable: true });
    await press('Início');
    await spin('2000-01-01T08:00:00Z');
    await fireEvent.press(screen.getAllByRole('button', { name: 'Fechar' })[0]);
    expect(onChange).not.toHaveBeenCalled();
    await press('Limpar Início');
    expect(onChange).toHaveBeenCalledWith(null);
  });
});

describe('DateRangeField', () => {
  const setup = async (range: DateRange) => {
    const onChange = jest.fn();
    await render(<DateRangeField label="Vencimento" {...range} onChange={onChange} />);
    return onChange;
  };

  it('escolhe o início e o fim, sem fim antes do início', async () => {
    const onChange = await setup({ from: '2026-12-10', to: '2026-12-20' });
    await press('Vencimento, até');
    expect(button('quarta-feira, 9 de dezembro')).toBeDisabled();
    await press('quarta-feira, 30 de dezembro');
    expect(onChange).toHaveBeenCalledWith({ from: '2026-12-10', to: '2026-12-30' });
  });

  it('descarta o fim quando o novo início passa dele', async () => {
    const onChange = await setup({ from: '2026-12-10', to: '2026-12-20' });
    await press('Vencimento, de');
    await press('segunda-feira, 21 de dezembro');
    expect(onChange).toHaveBeenCalledWith({ from: '2026-12-21', to: null });
  });

  it('limpa as duas datas', async () => {
    const onChange = await setup({ from: null, to: '2026-12-20' });
    await press('Limpar Vencimento');
    expect(onChange).toHaveBeenCalledWith({ from: null, to: null });
  });
});

it('MonthField escolhe e limpa o mês', async () => {
  const onChange = jest.fn();
  await render(<MonthField label="Competência" value="2026-10" clearable onChange={onChange} />);
  expect(screen.getByText('Outubro de 2026')).toBeOnTheScreen();
  await press('Competência');
  await press('Dezembro de 2026');
  expect(onChange).toHaveBeenLastCalledWith('2026-12');
  await press('Limpar Competência');
  expect(onChange).toHaveBeenLastCalledWith(null);
});
