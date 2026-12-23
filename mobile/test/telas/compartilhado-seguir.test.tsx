import { View } from 'react-native';
import { act, fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { Button } from '@/components/Button';
import { Text } from '@/components/Text';
import { useFollow } from '@/features/comentarios/useFollow';

function Record() {
  const follow = useFollow('CONSULTATION', 'at-1');
  return (
    <View>
      <Text>Ficha</Text>
      {follow.available && <Button title={follow.label} loading={follow.busy} onPress={follow.toggle} />}
      <Text>{`${follow.followers} seguindo`}</Text>
      <Button
        title="Dois toques"
        onPress={() => {
          follow.toggle();
          follow.toggle();
        }}
      />
    </View>
  );
}

const open = (answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(
    '/ficha',
    { ficha: Record },
    { 'GET /follows': { following: false, followers: 2 }, ...answers },
    options,
  );

test('segue e deixa de seguir, com o aviso do web', async () => {
  await open({
    'POST /follows': { following: true, followers: 3 },
    'DELETE /follows': { following: false, followers: 2 },
  });
  await fireEvent.press(await screen.findByText('Seguir'));
  expect(await screen.findByText('Você vai receber os avisos deste registro.')).toBeTruthy();
  expect(await screen.findByText('3 seguindo')).toBeTruthy();
  expect(server.sent('POST /follows')[0].body).toEqual({ entity: 'CONSULTATION', id: 'at-1' });
  await fireEvent.press(screen.getByText('Deixar de seguir'));
  expect(await screen.findByText('Você não vai mais receber os avisos deste registro.')).toBeTruthy();
  expect(await screen.findByText('Seguir')).toBeTruthy();
  expect(server.sent('DELETE /follows')[0].query.toString()).toBe('entity=CONSULTATION&id=at-1');
  expect(server.missing).toEqual([]);
});

test('toques repetidos enviam uma vez só', async () => {
  let finish: (value: unknown) => void = () => undefined;
  await open({ 'POST /follows': () => new Promise((resolve) => (finish = resolve)) });
  await screen.findByText('Seguir');
  await fireEvent.press(screen.getByText('Dois toques'));
  await act(async () => finish({ following: true, followers: 3 }));
  expect(await screen.findByText('Deixar de seguir')).toBeTruthy();
  expect(server.sent('POST /follows')).toHaveLength(1);
});

test('recusa: explica e mantém como estava', async () => {
  await open({ 'POST /follows': new Refusal(404, 'NOT_FOUND', 'Atendimento não encontrado.') });
  await fireEvent.press(await screen.findByText('Seguir'));
  expect(await screen.findByText('Atendimento não encontrado.')).toBeTruthy();
  expect(screen.getByText('Seguir')).toBeTruthy();
});

test('escritório só para consulta: não aparece nem consulta', async () => {
  await open({}, { me: person({ tenant: { readOnly: true } }) });
  await waitFor(() => expect(screen.getByText('Ficha')).toBeTruthy());
  expect(screen.queryByText('Seguir')).toBeNull();
  expect(server.sent('GET /follows')).toHaveLength(0);
});
