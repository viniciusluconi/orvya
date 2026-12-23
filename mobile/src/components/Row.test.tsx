import { render, screen } from '@testing-library/react-native';
import { Button } from './Button';
import { Row, RowText } from './Row';

test('linha que só informa não é lida como botão desligado e deixa alcançar o botão de dentro', async () => {
  await render(
    <Row testID="linha" trailing={<Button title="Encerrar" onPress={() => undefined} />}>
      <RowText>Chrome no Windows</RowText>
    </Row>,
  );
  const row = screen.getByTestId('linha');
  expect(row.props.accessible).toBe(false);
  expect(row.props.accessibilityState).toBeUndefined();
  expect(screen.getByRole('button', { name: 'Encerrar' })).toBeOnTheScreen();
});

test('linha que abre algo é um botão', async () => {
  await render(
    <Row onPress={() => undefined}>
      <RowText>Silva x Lima</RowText>
    </Row>,
  );
  expect(screen.getByRole('button', { name: 'Silva x Lima' })).toBeOnTheScreen();
});
