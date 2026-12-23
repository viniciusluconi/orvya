import { Stack } from 'expo-router';
import { EditActivityScreen, NewActivityScreen } from '@/features/atividades/ActivityFormScreen';
import { detail, freezeToday, LOOKUPS, MATTER, record } from '../dados/atividades';
import { fireEvent, openScreen, screen, server, testRouter, waitFor, type ServerRequest } from '../telas';

const start = (answers: Record<string, unknown> = {}) =>
  openScreen(
    '/agenda',
    { _layout: Stack, 'atividades/nova': NewActivityScreen, 'atividades/[id]/editar': EditActivityScreen },
    { ...LOOKUPS, ...answers },
    { others: ['agenda', 'atividades/[id]'] },
  );
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const press = async (name: string | RegExp) => fireEvent.press(await button(name));
const sent = (route: string) => server.sent(route).at(-1) as ServerRequest;
const leftForm = () => waitFor(() => expect(screen).toHavePathname('/agenda'));

beforeEach(() => void freezeToday());
afterEach(() => jest.useRealTimers());

test('registra no processo de origem, hoje e sem hora', async () => {
  await start({ 'POST /activities/records': detail(record({ id: 'novo' })) });
  await testRouter.push('/atividades/nova?tipo=RECORD&processo=m1&processoNome=Marina');
  await fireEvent.changeText(
    await screen.findByLabelText('Registro'),
    'Cliente ligou.\nVai enviar o RG & o CPF.',
  );
  // O processo já é conhecido e não aparece como campo.
  expect(screen.queryByRole('button', { name: 'Processo, obrigatório' })).toBeNull();
  await press('Salvar');
  await leftForm();
  expect(sent('POST /activities/records').body).toEqual({
    contentHtml: '<p>Cliente ligou.</p><p>Vai enviar o RG &amp; o CPF.</p>',
    matterId: 'm1',
    responsibleId: 'u-carla',
    date: '2026-12-22',
    time: null,
  });
  expect(await screen.findByText('O registro foi adicionado.')).toBeTruthy();
});

test('sem origem, pede o processo e o texto', async () => {
  await start({ 'GET /suggest': [{ id: 'm1', label: MATTER.title, kind: 'MATTER' }] });
  await testRouter.push('/atividades/nova?tipo=RECORD');
  await press('Salvar');
  expect(await screen.findByText('Processo, Registro')).toBeTruthy();
  expect(screen.getAllByText('Obrigatório')).toHaveLength(2);
  await press('Processo, obrigatório');
  await press(MATTER.title);
  await waitFor(() => expect(screen.getAllByText('Obrigatório')).toHaveLength(1));
  expect(server.sent('POST /activities/records')).toHaveLength(0);
});

test('edita com a data e a hora de Brasília e o texto que já havia', async () => {
  const existing = detail(record({ id: 'a1', description: '<p>Cliente confirmou.</p>' }));
  await start({ 'GET /activities/a1': existing, 'PUT /activities/records/a1': existing });
  await testRouter.push('/atividades/a1/editar');
  expect(await button('Hora')).toHaveAccessibilityValue({ text: '15:20' });
  await fireEvent.changeText(screen.getByLabelText('Registro'), 'Cliente confirmou por telefone.');
  await press('Salvar');
  await leftForm();
  expect(sent('PUT /activities/records/a1').body).toEqual({
    contentHtml: '<p>Cliente confirmou por telefone.</p>',
    matterId: 'm1',
    responsibleId: 'u-carla',
    date: '2026-12-21',
    time: '15:20',
  });
  expect(await screen.findByText('O registro foi atualizado.')).toBeTruthy();
});
