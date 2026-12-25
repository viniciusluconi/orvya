import 'react-native-gesture-handler/jestSetup';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { act } from 'react';
import { State, type Gesture } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { setTimeZone } from '@/lib/format';
import { colors } from '@/theme';
import { MonthCalendar, MonthPicker, PeriodNav, type MonthCalendarProps } from './Calendar';

jest.mock('react-native-worklets', () => jest.requireActual('react-native-worklets/src/mock'));

const setup = async (props: Partial<MonthCalendarProps> = {}) => {
  const onSelect = jest.fn();
  const onMonthChange = jest.fn();
  await render(
    <MonthCalendar month="2026-12" onMonthChange={onMonthChange} onSelect={onSelect} {...props} />,
  );
  return { onSelect, onMonthChange };
};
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

describe('MonthCalendar', () => {
  it('lê o dia com a semana, a quantidade e "hoje" no fuso do escritório', async () => {
    await setup({ counts: { '2026-12-22': 3, '2026-12-23': 1, '2027-01-01': 5 } });
    expect(button('terça-feira, 22 de dezembro, 3 compromissos, hoje')).toBeOnTheScreen();
    expect(button('quarta-feira, 23 de dezembro, 1 compromisso')).toBeOnTheScreen();
    // Dia de outro mês não mostra quantidade.
    expect(button('sexta-feira, 1 de janeiro')).toBeOnTheScreen();
  });

  it('segue o fuso configurado e vira o dia sozinho', async () => {
    setTimeZone('Asia/Tokyo');
    await setup();
    expect(button('quarta-feira, 23 de dezembro, hoje')).toBeOnTheScreen();
    await act(async () => void jest.advanceTimersByTime(15 * 3_600_000));
    expect(button('quinta-feira, 24 de dezembro, hoje')).toBeOnTheScreen();
  });

  it('pinta hoje de preto mesmo quando é o dia escolhido', async () => {
    await setup({ value: '2026-12-22' });
    const today = button(/hoje$/);
    expect(today).toBeSelected();
    expect(today.children[0]).toHaveStyle({ backgroundColor: colors.strong });
  });

  it('escolhe um dia e acompanha o mês quando o dia é de outro', async () => {
    const { onSelect, onMonthChange } = await setup({ value: '2026-12-10' });
    await press('terça-feira, 15 de dezembro');
    expect(onSelect).toHaveBeenLastCalledWith('2026-12-15');
    expect(onMonthChange).not.toHaveBeenCalled();
    await press('sábado, 2 de janeiro');
    expect(onSelect).toHaveBeenLastCalledWith('2027-01-02');
    expect(onMonthChange).toHaveBeenLastCalledWith('2027-01');
  });

  it('troca de mês pelas setas, na virada do ano', async () => {
    const { onMonthChange } = await setup();
    await press('Próximo mês');
    expect(onMonthChange).toHaveBeenLastCalledWith('2027-01');
    await press('Mês anterior');
    expect(onMonthChange).toHaveBeenLastCalledWith('2026-11');
  });

  it('troca de mês pelo gesto lateral, dentro dos limites', async () => {
    const { onMonthChange } = await setup({ max: '2026-12-31' });
    const swipe = (translationX: number) =>
      act(async () =>
        fireGestureHandler<ReturnType<typeof Gesture.Pan>>(getByGestureTestId('month-swipe'), [
          { state: State.BEGAN },
          { state: State.ACTIVE, translationX: translationX / 2 },
          { state: State.END, translationX },
        ]),
      );
    await swipe(-120);
    await swipe(30);
    expect(onMonthChange).not.toHaveBeenCalled();
    await swipe(120);
    expect(onMonthChange).toHaveBeenCalledWith('2026-11');
  });

  it('bloqueia dias e meses fora dos limites', async () => {
    const { onSelect } = await setup({ min: '2026-12-10', max: '2026-12-31' });
    expect(button('quarta-feira, 9 de dezembro')).toBeDisabled();
    expect(button('quinta-feira, 10 de dezembro')).toBeEnabled();
    expect(button('sexta-feira, 1 de janeiro')).toBeDisabled();
    expect(button('Mês anterior')).toBeDisabled();
    expect(button('Próximo mês')).toBeDisabled();
    await press('quarta-feira, 9 de dezembro');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('abre a escolha de mês pelo nome do mês', async () => {
    const { onMonthChange } = await setup();
    await press('Dezembro de 2026');
    await press('Março de 2026');
    expect(onMonthChange).toHaveBeenCalledWith('2026-03');
    expect(button('Mês anterior')).toBeOnTheScreen();
  });

  it('mostra seis semanas, ou só as do mês no modo compacto', async () => {
    await setup();
    expect(screen.getAllByTestId(/^day-/)).toHaveLength(42);
    await screen.rerender(
      <MonthCalendar month="2026-02" compact header="none" onMonthChange={jest.fn()} onSelect={jest.fn()} />,
    );
    expect(screen.getAllByTestId(/^day-/)).toHaveLength(28);
    expect(screen.queryByRole('button', { name: 'Mês anterior' })).not.toBeOnTheScreen();
  });

  it('mostra até três pontos e o restante em número', async () => {
    await setup({
      marks: { '2026-12-24': Array.from({ length: 5 }, () => ({ color: colors.primary })) },
      noun: ['atividade', 'atividades'],
    });
    expect(button('quinta-feira, 24 de dezembro, 5 atividades')).toHaveTextContent('24+2');
  });
});

describe('MonthPicker', () => {
  it('troca o ano e escolhe o mês', async () => {
    const onSelect = jest.fn();
    await render(<MonthPicker value="2026-12" onSelect={onSelect} />);
    expect(button('Dezembro de 2026')).toBeSelected();
    await press('Próximo ano');
    await press('Janeiro de 2027');
    expect(onSelect).toHaveBeenCalledWith('2027-01');
  });

  it('chega a um ano distante pela lista de anos', async () => {
    const onSelect = jest.fn();
    await render(<MonthPicker value={null} onSelect={onSelect} />);
    await press('2026');
    for (let i = 0; i < 4; i++) await press('Anos anteriores');
    await press('1975');
    await press('Maio de 1975');
    expect(onSelect).toHaveBeenCalledWith('1975-05');
  });

  it('respeita os limites', async () => {
    await render(<MonthPicker value="2026-12" min="2026-11" max="2027-02" onSelect={jest.fn()} />);
    expect(button('Outubro de 2026')).toBeDisabled();
    expect(button('Novembro de 2026')).toBeEnabled();
    expect(button('Ano anterior')).toBeDisabled();
    await press('Próximo ano');
    expect(button('Março de 2027')).toBeDisabled();
    expect(button('Próximo ano')).toBeDisabled();
  });
});

it('PeriodNav anda entre períodos e abre a escolha', async () => {
  const handlers = { onPrevious: jest.fn(), onNext: jest.fn(), onPress: jest.fn() };
  await render(<PeriodNav label="Dezembro de 2026" {...handlers} />);
  await press('Anterior');
  await press('Próximo');
  await press('Dezembro de 2026');
  for (const handler of Object.values(handlers)) expect(handler).toHaveBeenCalledTimes(1);
});
