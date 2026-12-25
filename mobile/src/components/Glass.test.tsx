import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { colors, layers, SETTINGS_LOOK, shadesOf, type Color } from '@/theme';
import { Button, IconButton } from './Button';
import { Glass } from './Glass';
import { HeaderButton, headerIcons, stackHeaderOptions } from './Header';
import { Block, Page } from './Surface';

jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), Stack: { Screen: () => null } }));
// Um iPhone com o iOS 26, em que o sistema põe os botões da barra no vidro.
jest.mock('expo-glass-effect', () => ({
  isLiquidGlassAvailable: () => true,
  isGlassEffectAPIAvailable: () => true,
}));

const styleOf = (node: { props: { style?: StyleProp<ViewStyle> } }) =>
  StyleSheet.flatten(node.props.style) ?? {};
/** A cor de fundo no claro, também como o Android a pinta. */
const fillOf = (node: Parameters<typeof styleOf>[0]) => {
  const { backgroundColor } = styleOf(node);
  return backgroundColor && shadesOf(backgroundColor as Color).light;
};
const light = (color: Color) => shadesOf(color).light;
const button = (name: string) => screen.getByRole('button', { name });

test('cada botão tem a cor do papel dele e responde ao toque', async () => {
  const press = jest.fn();
  await render(
    <>
      <Button title="Concluir" onPress={press} />
      <Button title="Dispensar" variant="neutral" onPress={press} />
      <IconButton icon="plus" label="Adicionar" onPress={press} />
    </>,
  );
  const white = SETTINGS_LOOK ? layers.white[1] : colors.pill;
  expect(['Concluir', 'Dispensar', 'Adicionar'].map((name) => fillOf(button(name)))).toEqual([
    light(colors.primary),
    light(white),
    light(white),
  ]);
  for (const name of ['Concluir', 'Dispensar', 'Adicionar']) await fireEvent.press(button(name));
  expect(press).toHaveBeenCalledTimes(3);
});

// O vidro branco do iOS 26 não fica, no aparelho, no mesmo tom do conteúdo.
(SETTINGS_LOOK ? test : test.skip)(
  'no iPhone, botões, abas e pesquisa têm o mesmo branco sólido dos blocos',
  async () => {
    await render(
      <Page grouped>
        <Glass testID="abas" />
        <Glass inline testID="pesquisa" />
        <Button title="Filtrar" variant="neutral" onPress={jest.fn()} />
        <Block testID="bloco">
          <Button title="Trocar" variant="neutral" onPress={jest.fn()} />
        </Block>
      </Page>,
    );
    const block = fillOf(screen.getByTestId('bloco'));
    expect(block).toBe(light(layers.white[1]));
    for (const node of [screen.getByTestId('abas'), screen.getByTestId('pesquisa'), button('Filtrar')])
      expect(fillOf(node)).toBe(block);
    // Branco sobre branco sumiria.
    expect(fillOf(button('Trocar'))).toBe(light(colors.neutral));
  },
);

test('o botão tem a altura pedida e não cresce além dela', async () => {
  await render(<Button title="Esqueceu a senha?" variant="neutral" onPress={jest.fn()} />);
  const style = styleOf(button('Esqueceu a senha?'));
  expect(style).toMatchObject({ minHeight: 40, borderRadius: 20 });
  expect(style).not.toHaveProperty('flex');
  expect(style).not.toHaveProperty('flexGrow');
});

test('desligado, o botão clareia e não responde', async () => {
  const press = jest.fn();
  await render(<Button title="Salvar" disabled onPress={press} />);
  expect(styleOf(button('Salvar')).opacity).toBe(0.5);
  await fireEvent.press(button('Salvar'));
  expect(press).not.toHaveBeenCalled();
});

test('dentro de um grupo ou de um campo, o botão é só o ícone', async () => {
  await render(
    <>
      <Glass>
        <IconButton icon="search" label="Pesquisar" onPress={jest.fn()} />
      </Glass>
      <IconButton icon="times" label="Limpar" variant="plain" onPress={jest.fn()} />
    </>,
  );
  for (const name of ['Pesquisar', 'Limpar']) expect(fillOf(button(name))).toBeUndefined();
});

test('na barra do iPhone, quem desenha a pílula é o sistema, e o botão de voltar é o dele', async () => {
  await render(
    <>
      {headerIcons([{ icon: 'plus', label: 'Adicionar', onPress: jest.fn() }])}
      <HeaderButton title="Fechar" onPress={jest.fn()} />
    </>,
  );
  expect(button('Adicionar')).toBeTruthy();
  expect(screen.queryByTestId('pilula')).toBeNull();
  expect(stackHeaderOptions.headerLeft).toBeUndefined();
});

test('com um menu, o toque é do menu do iPhone, que sai do próprio botão', async () => {
  const task = jest.fn();
  await render(
    <IconButton icon="plus" label="Adicionar" menu={{ actions: [{ label: 'Tarefa', onPress: task }] }} />,
  );
  await fireEvent.press(button('Adicionar'));
  await fireEvent.press(screen.getByRole('menuitem', { name: 'Tarefa' }));
  expect(task).toHaveBeenCalledTimes(1);
});
