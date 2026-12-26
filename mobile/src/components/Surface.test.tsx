import { render, screen } from '@testing-library/react-native';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors, layers, shadesOf, type Color } from '@/theme';
import { TextField } from './Field';
import { Block, OnSheet, OnSidebar, Page, RaisedScreen, useBackdrop, useFill, useGrouped } from './Surface';

jest.mock('expo-router', () => ({ Stack: { Screen: () => null } }));

/** Mostra o que há atrás e o que um campo seria ali. */
function Probe({ id }: { id: string }) {
  return (
    <View
      testID={id}
      style={{ backgroundColor: useBackdrop(), borderColor: useFill(), opacity: useGrouped() ? 1 : 0 }}
    />
  );
}
const at = (id: string) => {
  const { backgroundColor, borderColor, opacity } = screen.getByTestId(id).props.style;
  return {
    backdrop: shadesOf(backgroundColor as Color),
    fill: shadesOf(borderColor as Color),
    grouped: !!opacity,
  };
};

test('no claro, o bloco é branco, e o que fica dentro dele alterna com o cinza; no escuro, cada camada é um degrau mais clara', async () => {
  await render(
    <Page grouped>
      <Probe id="tela" />
      <Block>
        <Probe id="bloco" />
        <Block>
          <Probe id="dentro" />
        </Block>
      </Block>
    </Page>,
  );
  expect(at('tela')).toEqual({
    backdrop: shadesOf(colors.background),
    fill: shadesOf(layers.white[1]),
    grouped: true,
  });
  expect(at('bloco')).toEqual({
    backdrop: shadesOf(layers.white[1]),
    fill: shadesOf(layers.fill[2]),
    grouped: false,
  });
  expect(at('dentro')).toEqual({
    backdrop: shadesOf(layers.fill[2]),
    fill: shadesOf(layers.white[3]),
    grouped: true,
  });
});

test('no iPhone, nenhum bloco nem campo tem sombra: o fundo dos Ajustes já os separa', async () => {
  await render(
    <Page grouped>
      <Block testID="bloco">
        <Block testID="dentro" />
        <TextField label="Dentro" value="" onChangeText={jest.fn()} />
      </Block>
      <TextField label="Fora" value="" onChangeText={jest.fn()} />
    </Page>,
  );
  const lifted = (node: { props: { style?: StyleProp<ViewStyle> } } | null) =>
    !!StyleSheet.flatten(node?.props.style)?.boxShadow;
  expect(lifted(screen.getByTestId('bloco'))).toBe(false);
  expect(lifted(screen.getByTestId('dentro'))).toBe(false);
  expect(lifted(screen.getByLabelText('Fora').parent)).toBe(false);
  expect(lifted(screen.getByLabelText('Dentro').parent)).toBe(false);
});

test('a folha do iPhone começa um degrau à frente da tela', async () => {
  await render(
    <RaisedScreen>
      <Page>
        <Probe id="folha" />
      </Page>
    </RaisedScreen>,
  );
  expect(at('folha')).toMatchObject({
    backdrop: shadesOf(layers.page[1]),
    fill: shadesOf(layers.white[2]),
  });
});

test('no vidro, o fundo é o dele, e os campos são brancos; no menu lateral, o fundo da tela, um degrau mais claro no escuro', async () => {
  await render(
    <>
      <OnSheet>
        <Probe id="vidro" />
      </OnSheet>
      <OnSidebar>
        <Probe id="menu" />
      </OnSidebar>
    </>,
  );
  expect(at('vidro')).toMatchObject({ backdrop: { light: 'transparent' }, fill: shadesOf(layers.white[2]) });
  expect(at('menu').backdrop).toEqual(shadesOf(colors.sidebar));
});
