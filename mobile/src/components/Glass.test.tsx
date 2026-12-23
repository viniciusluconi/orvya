import type { ComponentProps } from 'react';
import type { View as RNView } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { colors } from '@/theme';
import { Button, IconButton } from './Button';
import { DrawnGlass, Glass } from './Glass';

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
  expect(screen.getAllByTestId('vidro').map(({ props }) => props.tintColor)).toEqual([
    colors.primary,
    undefined,
    undefined,
  ]);
  for (const name of ['Concluir', 'Dispensar', 'Adicionar'])
    await fireEvent.press(screen.getByRole('button', { name }));
  expect(press).toHaveBeenCalledTimes(3);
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
