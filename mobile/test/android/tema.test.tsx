import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useEffect, useState } from 'react';
import { processColor, StyleSheet } from 'react-native';
import { TextField } from '@/components/Field';
import { Glass } from '@/components/Glass';
import { PressScale } from '@/components/PressScale';
import { Block, Page } from '@/components/Surface';
import { alpha, colors, glassShadow, SchemeProvider, shadesOf } from '@/theme';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  Stack: Object.assign(() => null, { Screen: () => null }),
}));

// O tema do aparelho, que avisa quem o acompanha quando muda, como o do sistema.
const mockSystem = { scheme: 'light', listeners: new Set<() => void>() };
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({
  __esModule: true,
  default: () =>
    jest.requireActual<typeof import('react')>('react').useSyncExternalStore(
      (listener) => {
        mockSystem.listeners.add(listener);
        return () => void mockSystem.listeners.delete(listener);
      },
      () => mockSystem.scheme,
    ),
}));
const turn = (scheme: 'light' | 'dark') =>
  act(async () => {
    mockSystem.scheme = scheme;
    mockSystem.listeners.forEach((listener) => listener());
  });
beforeEach(() => {
  mockSystem.scheme = 'light';
});

const mounted = jest.fn();
function Form() {
  const [text, setText] = useState('');
  useEffect(() => mounted(), []);
  return (
    <SchemeProvider>
      <Page testID="tela">
        <Block testID="bloco">
          <TextField label="Observações" value={text} onChangeText={setText} />
        </Block>
      </Page>
    </SchemeProvider>
  );
}

const background = (id: string) =>
  StyleSheet.flatten(screen.getByTestId(id).props.style).backgroundColor;

test('o tema muda com a tela aberta: as cores trocam, e o que foi digitado continua no lugar', async () => {
  await render(<Form />);
  await fireEvent.changeText(screen.getByLabelText('Observações'), 'Levar duas vias');
  const field = screen.getByLabelText('Observações');
  expect([background('tela'), background('bloco')]).toEqual(['#FFFFFF', '#F5F5F7']);

  await turn('dark');
  expect([background('tela'), background('bloco')]).toEqual(['#000000', '#1C1C1E']);
  expect(screen.getByLabelText('Observações').props.value).toBe('Levar duas vias');
  // O mesmo campo, e não outro com o mesmo texto: o teclado e o cursor ficam onde estavam.
  expect(screen.getByLabelText('Observações')).toBe(field);
  expect(mounted).toHaveBeenCalledTimes(1);
});

test('o campo usa a letra do app, e a seleção não cobre o texto', async () => {
  await render(<Form />);
  const { style, selectionColor, cursorColor } = screen.getByLabelText('Observações').props;
  expect(StyleSheet.flatten(style)).toMatchObject({ fontFamily: 'Inter', fontSize: 17 });
  expect(cursorColor).toBe(shadesOf(colors.link).light);
  expect(selectionColor).toBe(shadesOf(alpha(colors.link, 0.3)).light);
});

test('cada par de cores é um valor só dele, que o Android ainda lê como a cor clara', () => {
  // As duas são brancas no claro, e só uma muda no escuro.
  expect(colors.background).not.toBe(colors.onStrong);
  for (const color of [colors.background, colors.onStrong])
    expect(processColor(color)).toBe(processColor('#FFFFFF'));
});

test('a sombra e o fundo de um botão também trocam', async () => {
  await render(
    <SchemeProvider>
      <Glass testID="vidro" />
      <PressScale testID="botao" style={{ backgroundColor: colors.text }}>
        {null}
      </PressScale>
    </SchemeProvider>,
  );
  await turn('dark');
  const { boxShadow } = StyleSheet.flatten(screen.getByTestId('vidro').props.style);
  expect(boxShadow[0].color).toBe(shadesOf(glassShadow.boxShadow[0].color).dark);
  expect(background('botao')).toBe(shadesOf(colors.text).dark);
});
