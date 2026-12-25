import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { chooseFromMenus, onMenu, openedMenus } from '../../test/menu';
import { Menu, type MenuContent } from './Menu';
import { menuGroups, SYMBOLS } from './menuContent';

const content = (press: jest.Mock): MenuContent => ({
  actions: [
    { label: 'Editar', icon: 'edit', onPress: () => press('editar') },
    { label: 'Mover', hidden: true, onPress: () => press('mover') },
    { label: 'Baixar', disabled: true, onPress: () => press('baixar') },
    { label: 'Excluir', icon: 'trash-alt', destructive: true, onPress: () => press('excluir') },
  ],
});

test('o toque abre o menu do iPhone só com o que a pessoa pode fazer', async () => {
  const press = jest.fn();
  chooseFromMenus('Excluir');
  await render(
    <Menu menu={content(press)} accessibilityLabel="Mais ações">
      <Text>…</Text>
    </Menu>,
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Mais ações' }));
  expect(openedMenus).toEqual([
    {
      title: undefined,
      options: ['Editar', 'Baixar', 'Excluir'],
      destructive: ['Excluir'],
      disabled: ['Baixar'],
      selected: undefined,
    },
  ]);
  expect(press.mock.calls).toEqual([['excluir']]);
});

test('se a lista muda com o menu aberto, vale o nome que a pessoa tocou', async () => {
  const press = jest.fn();
  const at = (label: string) => ({ label, onPress: () => press(label) });
  const Sections = ({ names }: { names: string[] }) => (
    <Menu menu={{ actions: names.map(at) }} accessibilityLabel="Seções">
      <Text>…</Text>
    </Menu>
  );
  let tap = () => undefined as void;
  onMenu((_, choose) => {
    tap = () => choose(1);
  });
  const view = await render(<Sections names={['Processos', 'Notificações']} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Seções' }));
  await view.rerender(<Sections names={['Processos', 'Cobranças', 'Notificações']} />);
  tap();
  expect(press.mock.calls).toEqual([['Notificações']]);
});

test('sem nenhuma ação, o conteúdo continua e o botão fica desligado', async () => {
  await render(
    <Menu menu={{ actions: [] }} accessibilityLabel="Mais ações">
      <Text>…</Text>
    </Menu>,
  );
  expect(screen.getByRole('button', { name: 'Mais ações' })).toBeDisabled();
  expect(screen.getByText('…')).toBeTruthy();
});

test('a que destrói vem separada das outras, e um grupo pode começar onde a tela pedir', () => {
  const at = (label: string, look = {}) => ({ label, onPress: jest.fn(), ...look });
  const groups = menuGroups([at('A'), at('B', { divided: true }), at('C'), at('D', { destructive: true })]);
  expect(groups.map((group) => group.map(({ label }) => label))).toEqual([['A'], ['B', 'C'], ['D']]);
});

test('o ícone do Assistente é o do app, e os outros são símbolos do sistema', () => {
  const { assistant, ...system } = SYMBOLS;
  expect(assistant).toBe('Assistente');
  for (const symbol of Object.values(system)) expect(symbol).toMatch(/^[a-z][a-z0-9.]*$/);
});
