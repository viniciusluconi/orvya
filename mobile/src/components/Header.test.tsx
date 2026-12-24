import type { ComponentProps } from 'react';
import { Stack } from 'expo-router';
import type { View as RNView } from 'react-native';
import { fireEvent, openScreen, screen, testRouter } from '../../test/telas';
import { HeaderButton, headerIcons, modalOptions, stackHeaderOptions } from './Header';
import { Text } from './Text';

// Um iPhone de antes do iOS 26: o sistema não põe os botões da barra no vidro.
jest.mock('expo-glass-effect', () => ({
  isLiquidGlassAvailable: () => false,
  isGlassEffectAPIAvailable: () => false,
}));
jest.mock('expo-blur', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { BlurView: (props: ComponentProps<typeof RNView>) => <View testID="pilula" {...props} /> };
});

const add = jest.fn();
const Record = () => (
  <>
    <Stack.Screen
      options={{
        headerRight: () =>
          headerIcons([
            { icon: 'plus', label: 'Adicionar', onPress: add },
            { icon: 'edit', label: 'Editar', onPress: jest.fn() },
            { icon: 'trash-alt', label: 'Excluir', hidden: true },
          ]),
      }}
    />
    <Text>Registro</Text>
  </>
);
const Form = () => <Text>Formulário</Text>;
const layout = () => (
  <Stack screenOptions={stackHeaderOptions}>
    <Stack.Screen name="formulario" options={modalOptions} />
  </Stack>
);
const open = () =>
  openScreen('/agenda', { _layout: layout, agenda: Form, registro: Record, formulario: Form });

test('o app desenha a pílula dos botões da barra, também no de voltar', async () => {
  await open();
  // Na primeira tela não há para onde voltar.
  expect(screen.queryByTestId('pilula', { includeHiddenElements: true })).toBeNull();
  await testRouter.push('/registro');
  // Uma pílula para o voltar e outra para as ações, juntas.
  expect(await screen.findAllByTestId('pilula', { includeHiddenElements: true })).toHaveLength(2);
  expect(screen.queryByLabelText('Excluir')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Adicionar'));
  expect(add).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByLabelText('Voltar'));
  expect(screen).toHavePathname('/agenda');
});

test('sem nenhum botão à mostra, a barra não ganha uma pílula vazia', () => {
  expect(headerIcons([{ icon: 'plus', label: 'Adicionar', hidden: true }])).toBeNull();
});

test('a folha de um formulário não tem botão na barra', async () => {
  await open();
  await testRouter.push('/formulario');
  expect(screen).toHavePathname('/formulario');
  expect(screen.queryByLabelText('Voltar')).toBeNull();
});

test('o botão de texto também fica na pílula e, desligado, não responde', async () => {
  const press = jest.fn();
  await openScreen('/agenda', {
    agenda: () => (
      <>
        <HeaderButton title="Todas" onPress={press} />
        <HeaderButton title="Nenhuma" disabled onPress={press} />
      </>
    ),
  });
  expect(screen.getAllByTestId('pilula', { includeHiddenElements: true })).toHaveLength(2);
  await fireEvent.press(screen.getByRole('button', { name: 'Todas' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Nenhuma' }));
  expect(press).toHaveBeenCalledTimes(1);
});
