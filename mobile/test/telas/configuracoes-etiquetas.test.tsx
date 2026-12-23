import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { answerAlert, TAGS } from '../dados/configuracoes';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { NewTagScreen, TagFormScreen } from '@/features/configuracoes/etiquetas/TagFormScreen';
import { TagsScreen } from '@/features/configuracoes/etiquetas/TagsScreen';

const ROUTES = {
  _layout: Stack as ComponentType,
  'configuracoes/etiquetas/index': TagsScreen,
  'configuracoes/etiquetas/nova': NewTagScreen,
  'configuracoes/etiquetas/[id]': TagFormScreen,
};
const LIST = '/configuracoes/etiquetas';

const open = (url = LIST, answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(url, ROUTES, { 'GET /tags': TAGS, ...answers }, options);

const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole('button', { name }));

afterEach(() => jest.restoreAllMocks());

test('mostra cada etiqueta com o uso', async () => {
  await open();
  expect(await screen.findByRole('button', { name: 'VIP, 2 contatos · 1 processo' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Indicação, Sem uso' })).toBeTruthy();
  expect(
    screen.getByText('Organize contatos, processos e atendimentos. Aplique na ficha de cada um.'),
  ).toBeTruthy();
  expect(server.missing).toEqual([]);
});

test('sem etiquetas, dá exemplos e oferece criar', async () => {
  await open(LIST, { 'GET /tags': [] });
  expect(await screen.findByText('Nenhuma etiqueta cadastrada')).toBeTruthy();
  expect(screen.getByText('Crie etiquetas como VIP ou Indicação para filtrar as listas.')).toBeTruthy();
  await fireEvent.press(screen.getAllByRole('button', { name: 'Nova etiqueta' }).at(-1)!);
  expect(screen).toHavePathname('/configuracoes/etiquetas/nova');
});

test('falha ao carregar mostra "Tentar novamente"', async () => {
  await open(LIST, { 'GET /tags': new Refusal(422, 'ERRO', 'Tente em instantes.') });
  expect(await screen.findByText('Tente em instantes.')).toBeTruthy();
  server.on({ 'GET /tags': TAGS });
  await press('Tentar novamente');
  expect(await screen.findByText('VIP')).toBeTruthy();
});

test('escritório só para consulta: vê as etiquetas, sem criar, abrir nem excluir', async () => {
  await open(LIST, {}, { me: person({ tenant: { readOnly: true } }) });
  expect(await screen.findByText('VIP')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Nova etiqueta' })).toBeNull();
  expect(screen.queryByRole('button', { name: /^VIP/ })).toBeNull();
});

test('cria com a cor escolhida; sem escolha, azul', async () => {
  await open(LIST, { 'POST /tags': TAGS[0] });
  await press('Nova etiqueta');
  await fireEvent.changeText(await screen.findByLabelText('Nome'), ' Inadimplente ');
  expect(screen.getByRole('radio', { name: 'Azul' })).toBeChecked();
  await fireEvent.press(screen.getByRole('radio', { name: 'Vermelho' }));
  expect(screen.getByRole('radio', { name: 'Vermelho' })).toBeChecked();
  expect(screen.getByRole('radio', { name: 'Azul' })).not.toBeChecked();
  await press('Salvar');
  expect(await screen.findByText('Etiqueta cadastrada.')).toBeTruthy();
  expect(server.sent('POST /tags')[0].body).toEqual({ name: 'Inadimplente', color: 'red' });
  await waitFor(() => expect(screen).toHavePathname(LIST));
  // A lista volta atualizada.
  await waitFor(() => expect(server.sent('GET /tags')).toHaveLength(2));
});

test('o nome é obrigatório e não se repete', async () => {
  await open('/configuracoes/etiquetas/nova', {
    'POST /tags': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'name', message: 'Já existe uma etiqueta com este nome.' }],
    }),
  });
  await press('Salvar');
  expect(await screen.findByText('Obrigatório')).toBeTruthy();
  expect(server.sent('POST /tags')).toEqual([]);
  await fireEvent.changeText(screen.getByLabelText('Nome'), 'vip');
  await press('Salvar');
  expect(await screen.findByText('Já existe uma etiqueta com este nome.')).toBeTruthy();
  expect(screen).toHavePathname('/configuracoes/etiquetas/nova');
});

test('o limite de etiquetas do escritório vira aviso', async () => {
  await open('/configuracoes/etiquetas/nova', {
    'POST /tags': new Refusal(422, 'TAG_LIMIT', 'O escritório pode ter até 100 etiquetas.'),
  });
  await fireEvent.changeText(await screen.findByLabelText('Nome'), 'Mais uma');
  await press('Salvar');
  expect(await screen.findByText('O escritório pode ter até 100 etiquetas.')).toBeTruthy();
});

test('edita o nome e a cor', async () => {
  await open(LIST, { 'PUT /tags/g-vip': TAGS[0] });
  await press(/^VIP/);
  expect((await screen.findByLabelText('Nome')).props.value).toBe('VIP');
  await fireEvent.changeText(screen.getByLabelText('Nome'), 'Cliente VIP');
  await fireEvent.press(screen.getByRole('radio', { name: 'Laranja' }));
  await press('Salvar');
  expect(await screen.findByText('Etiqueta atualizada.')).toBeTruthy();
  expect(server.sent('PUT /tags/g-vip')[0].body).toEqual({ name: 'Cliente VIP', color: 'amber' });
});

test('exclui pelo formulário, com a pergunta do web', async () => {
  const alert = answerAlert('Excluir');
  await open(LIST, { 'DELETE /tags/g-vip': undefined });
  await press(/^VIP/);
  await screen.findByLabelText('Nome');
  server.on({ 'GET /tags': [TAGS[1]] });
  await press('Excluir etiqueta');
  expect(alert.mock.calls[0].slice(0, 2)).toEqual([
    'Excluir etiqueta',
    'Excluir “VIP”? Ela sai de todos os contatos, processos e atendimentos.',
  ]);
  expect(await screen.findByText('Etiqueta excluída.')).toBeTruthy();
  await waitFor(() => expect(screen).toHavePathname(LIST));
  await waitFor(() => expect(screen.queryByText('VIP')).toBeNull());
});

test('exclui direto da linha, com quem usa o VoiceOver', async () => {
  answerAlert('Excluir');
  await open(LIST, { 'DELETE /tags/g-nova': undefined });
  const row = await screen.findByRole('button', { name: /^Indicação/ });
  await fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'Excluir etiqueta' } });
  expect(await screen.findByText('Etiqueta excluída.')).toBeTruthy();
  expect(server.sent('DELETE /tags/g-nova')).toHaveLength(1);
});
