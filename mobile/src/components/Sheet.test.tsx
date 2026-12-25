import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { size } from '@/theme';
import { onTablet } from '../../test/janela';
import { Sheet } from './Sheet';

jest.mock('expo-router', () => ({ Stack: { Screen: () => null } }));

const open = (onClose = jest.fn()) =>
  render(
    <Sheet open onClose={onClose} title="Filtros">
      <Text>Conteúdo</Text>
    </Sheet>,
  );

test('no iPhone, a folha vai de ponta a ponta; no iPad, é um cartão', async () => {
  await open();
  expect(screen.getByTestId('folha-de-vidro')).not.toHaveStyle({ maxWidth: size.sheet });
  await screen.unmount();
  onTablet(834);
  await open();
  expect(screen.getByTestId('folha-de-vidro')).toHaveStyle({ maxWidth: size.sheet });
});

test('fecha tocando fora, pelo puxador ou pelo gesto do VoiceOver', async () => {
  const close = jest.fn();
  await open(close);
  for (const target of screen.getAllByLabelText('Fechar')) await fireEvent.press(target);
  await fireEvent(screen.getByTestId('folha-de-vidro'), 'accessibilityEscape');
  expect(close).toHaveBeenCalledTimes(3);
});
