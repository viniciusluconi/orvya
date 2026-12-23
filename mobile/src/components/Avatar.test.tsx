import { act, render, screen } from '@testing-library/react-native';
import { Avatar, refreshPhotos } from './Avatar';

jest.mock('expo-image', () => {
  const { View } = jest.requireActual('react-native');
  return { Image: (props: object) => <View testID="foto" {...props} /> };
});

const address = () => screen.getByTestId('foto').props.source.uri as string;

test('trocar a foto busca a imagem de novo, porque o endereço dela é sempre o mesmo', async () => {
  await render(<Avatar name="Carla Mendes" photo="/me/photo" />);
  expect(address()).toMatch(/\/me\/photo$/);
  await act(async () => refreshPhotos());
  expect(address()).toMatch(/\/me\/photo\?v=1$/);
});

test('sem foto, mostra as iniciais', async () => {
  await render(<Avatar name="Carla Mendes" />);
  expect(screen.getByText('CM')).toBeOnTheScreen();
  expect(screen.queryByTestId('foto')).toBeNull();
});
