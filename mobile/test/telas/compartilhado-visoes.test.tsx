import { useState } from 'react';
import { View } from 'react-native';
import { fireEvent, openScreen, Refusal, screen, server, waitFor } from '../telas';
import { savedView } from '../dados/compartilhado';
import { Text } from '@/components/Text';
import { ViewTabs, type ViewChoice } from '@/features/visoes/ViewTabs';

const DEFAULTS: ViewChoice[] = [
  { id: 'all', name: 'Todos os processos', icon: 'folder', params: {} },
  { id: 'mine', name: 'Meus processos', icon: 'user-check', params: { mine: '1' } },
];
const VIEWS = [
  savedView(),
  savedView({ id: 'v-2', name: 'Trabalhistas', visibility: 'TEAM', teamName: 'Trabalhista' }),
  savedView({
    id: 'v-3',
    name: 'Pauta da semana',
    visibility: 'OFFICE',
    config: { params: { status: 'ALL' } },
  }),
];
const opened = jest.fn();

function List({ initial = 'all' }: { initial?: string }) {
  const [view, setView] = useState(initial);
  return (
    <View>
      <ViewTabs
        module="MATTERS"
        defaults={DEFAULTS}
        value={view}
        onOpen={(choice) => {
          opened(choice.id, choice.params);
          setView(choice.id);
        }}
      />
      <Text>Lista</Text>
    </View>
  );
}

beforeEach(() => opened.mockClear());

test('mostra as visões fixas e, depois, as salvas no web, com quem vê cada uma', async () => {
  await openScreen('/lista', { lista: List }, { 'GET /saved-views': VIEWS });
  await screen.findByLabelText('Pauta da semana, escritório');
  expect(screen.getAllByRole('tab').map((tab) => tab.props.accessibilityLabel)).toEqual([
    'Todos os processos',
    'Meus processos',
    'Cíveis importantes',
    'Trabalhistas, equipe Trabalhista',
    'Pauta da semana, escritório',
  ]);
  expect(screen.getByLabelText('Todos os processos')).toBeSelected();
  expect(server.sent('GET /saved-views')[0].query.get('module')).toBe('MATTERS');
  expect(server.missing).toEqual([]);
});

test('abrir uma visão entrega os filtros dela; tocar de novo os repõe', async () => {
  await openScreen('/lista', { lista: List }, { 'GET /saved-views': VIEWS });
  await fireEvent.press(await screen.findByLabelText('Pauta da semana, escritório'));
  expect(screen.getByLabelText('Pauta da semana, escritório')).toBeSelected();
  await fireEvent.press(screen.getByLabelText('Pauta da semana, escritório'));
  expect(opened.mock.calls).toEqual([
    ['v-3', { status: 'ALL' }],
    ['v-3', { status: 'ALL' }],
  ]);
});

test('sem as visões salvas, a lista segue com as fixas', async () => {
  await openScreen('/lista', { lista: List }, { 'GET /saved-views': new Refusal(400) });
  await waitFor(() => expect(server.sent('GET /saved-views')).toHaveLength(1));
  expect(screen.getAllByRole('tab')).toHaveLength(2);
});

test('uma visão apagada no web volta para a primeira', async () => {
  await openScreen('/lista', { lista: () => <List initial="v-9" /> }, { 'GET /saved-views': VIEWS });
  await screen.findByLabelText('Pauta da semana, escritório');
  expect(screen.getByLabelText('Todos os processos')).toBeSelected();
});
