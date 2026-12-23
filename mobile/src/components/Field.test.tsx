import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { RadioGroup } from './Field';

const OPTIONS = [
  { value: 'JUDICIAL', label: 'Judicial' },
  { value: 'EXTRAJUDICIAL', label: 'Extrajudicial' },
];

test('opções lado a lado: cada uma com a largura do próprio texto, e a escolha muda ao tocar', async () => {
  const change = jest.fn();
  await render(<RadioGroup inline value="JUDICIAL" onChange={change} options={OPTIONS} />);
  // Com `flex`, o texto ficaria com largura zero no iPhone. No navegador, o defeito não aparece.
  for (const { label } of OPTIONS)
    expect(StyleSheet.flatten(screen.getByText(label).parent?.props.style)).not.toHaveProperty('flex');
  await fireEvent.press(screen.getByRole('radio', { name: 'Judicial' }));
  expect(change).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('radio', { name: 'Extrajudicial' }));
  expect(change).toHaveBeenCalledWith('EXTRAJUDICIAL');
});
