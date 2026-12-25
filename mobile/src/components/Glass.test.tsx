import type { ComponentProps } from 'react';
import { StyleSheet, type View as RNView } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { colors, SchemeProvider, shadesOf } from '@/theme';
import { Button, IconButton } from './Button';
import { DrawnGlass, Glass } from './Glass';
import { HeaderButton, headerIcons, stackHeaderOptions } from './Header';

// Um iPhone com o vidro do iOS 26. Sem ele, o desenho equivalente é o que os outros testes percorrem.
jest.mock('expo-glass-effect', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    isLiquidGlassAvailable: () => true,
    isGlassEffectAPIAvailable: () => true,
    GlassView: (props: ComponentProps<typeof RNView>) => <View testID="vidro" {...props} />,
  };
});

test('cada botão tem o próprio vidro, na cor do papel dele, e responde ao toque', async () => {
  const press = jest.fn();
  await render(
    <>
      <Button title="Concluir" onPress={press} />
      <Button title="Dispensar" variant="neutral" onPress={press} />
      <IconButton icon="plus" label="Adicionar" onPress={press} />
    </>,
  );
  const white = shadesOf(colors.glass).light;
  expect(screen.getAllByTestId('vidro').map(({ props }) => props.tintColor)).toEqual([
    colors.primary,
    white,
    white,
  ]);
  for (const name of ['Concluir', 'Dispensar', 'Adicionar'])
    await fireEvent.press(screen.getByRole('button', { name }));
  expect(press).toHaveBeenCalledTimes(3);
});

test('com o aparelho no escuro, o vidro é grafite, e o da ação principal continua azul', async () => {
  // O preparo dos testes do React Native já troca esta função, que diz sempre "claro".
  const system = jest.requireMock<{ default: jest.Mock }>('react-native/Libraries/Utilities/useColorScheme');
  system.default.mockReturnValue('dark');
  await render(
    <SchemeProvider>
      <Button title="Concluir" onPress={jest.fn()} />
      <Button title="Dispensar" variant="neutral" onPress={jest.fn()} />
    </SchemeProvider>,
  );
  expect(screen.getAllByTestId('vidro').map(({ props }) => props.tintColor)).toEqual([
    colors.primary,
    shadesOf(colors.glass).dark,
  ]);
  system.default.mockReturnValue('light');
});

test('o vidro tem a altura do botão e não cresce além dela', async () => {
  await render(<Button title="Esqueceu a senha?" variant="neutral" onPress={jest.fn()} />);
  const glass = screen.getByTestId('vidro');
  const styles = [glass, ...glass.children.filter((child) => typeof child !== 'string')].map(({ props }) =>
    StyleSheet.flatten(props.style),
  );
  expect(styles[0]).toMatchObject({ minHeight: 40, borderRadius: 20 });
  // Num botão de altura livre, o iPhone estica até o fim da tela o que tem permissão para crescer.
  for (const style of styles) {
    expect(style).not.toHaveProperty('flex');
    expect(style).not.toHaveProperty('flexGrow');
  }
});

test('desligado, o vidro perde a cor e não reage', async () => {
  const press = jest.fn();
  await render(<Button title="Salvar" disabled onPress={press} />);
  expect(screen.getByTestId('vidro').props).toMatchObject({
    isInteractive: false,
    tintColor: 'rgba(39, 129, 246, 0.45)',
  });
  await fireEvent.press(screen.getByRole('button', { name: 'Salvar' }));
  expect(press).not.toHaveBeenCalled();
});

test('dentro de um grupo de vidro ou de um campo, o botão não desenha outro', async () => {
  await render(
    <>
      <Glass interactive>
        <IconButton icon="search" label="Pesquisar" onPress={jest.fn()} />
        <IconButton icon="plus" label="Adicionar" onPress={jest.fn()} />
      </Glass>
      <IconButton icon="times" label="Limpar" variant="plain" onPress={jest.fn()} />
    </>,
  );
  expect(screen.getAllByTestId('vidro')).toHaveLength(1);
});

test('na barra do iPhone, quem desenha a pílula é o sistema, e o botão de voltar é o dele', async () => {
  await render(
    <>
      {headerIcons([{ icon: 'plus', label: 'Adicionar', onPress: jest.fn() }])}
      <HeaderButton title="Fechar" onPress={jest.fn()} />
    </>,
  );
  expect(screen.getByRole('button', { name: 'Adicionar' })).toBeTruthy();
  expect(screen.queryByTestId('vidro')).toBeNull();
  expect(stackHeaderOptions.headerLeft).toBeUndefined();
});

test('com um menu, o toque é do menu do iPhone, que sai do próprio botão', async () => {
  const task = jest.fn();
  await render(
    <IconButton icon="plus" label="Adicionar" menu={{ actions: [{ label: 'Tarefa', onPress: task }] }} />,
  );
  expect(screen.getAllByTestId('vidro')).toHaveLength(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Adicionar' }));
  await fireEvent.press(screen.getByRole('menuitem', { name: 'Tarefa' }));
  expect(task).toHaveBeenCalledTimes(1);
});

test('nas linhas de uma lista longa, a pílula é só desenhada', async () => {
  const press = jest.fn();
  await render(
    <DrawnGlass>
      <Button title="Concluir" onPress={press} />
    </DrawnGlass>,
  );
  expect(screen.queryByTestId('vidro')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Concluir' }));
  expect(press).toHaveBeenCalledTimes(1);
});
