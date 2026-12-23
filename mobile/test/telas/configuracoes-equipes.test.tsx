import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { answerAlert, TEAMS } from '../dados/configuracoes';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { NewTeamScreen, TeamFormScreen } from '@/features/configuracoes/equipes/TeamFormScreen';
import { TeamsScreen } from '@/features/configuracoes/equipes/TeamsScreen';

const ROUTES = {
  _layout: Stack as ComponentType,
  'configuracoes/equipes/index': TeamsScreen,
  'configuracoes/equipes/nova': NewTeamScreen,
  'configuracoes/equipes/[id]': TeamFormScreen,
};
const LIST = '/configuracoes/equipes';
const PEOPLE = [
  { id: 'u-carla', label: 'Carla Mendes', sublabel: 'carla@exemplo.com.br' },
  { id: 'u-rafael', label: 'Rafael Prado', sublabel: 'rafael@exemplo.com.br' },
];

const open = (url = LIST, answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(url, ROUTES, { 'GET /office/teams': TEAMS, 'GET /suggest': PEOPLE, ...answers }, options);

const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole('button', { name }));

afterEach(() => jest.restoreAllMocks());

test('mostra as equipes com as pessoas e a quantidade', async () => {
  await open();
  expect(await screen.findByText('Equipe Cível')).toBeTruthy();
  expect(screen.getByText('Carla Mendes, Paulo Reis')).toBeTruthy();
  expect(screen.getByText('2 pessoas')).toBeTruthy();
  expect(screen.getByText('1 pessoa')).toBeTruthy();
  expect(server.missing).toEqual([]);
});

test('sem equipes, explica para que servem e oferece adicionar', async () => {
  await open(LIST, { 'GET /office/teams': [] });
  expect(await screen.findByText('Nenhuma equipe cadastrada')).toBeTruthy();
  expect(screen.getByText('Use equipes para restringir o acesso aos processos.')).toBeTruthy();
  await fireEvent.press(screen.getAllByRole('button', { name: 'Adicionar equipe' }).at(-1)!);
  expect(screen).toHavePathname('/configuracoes/equipes/nova');
});

test('falha ao carregar mostra "Tentar novamente"', async () => {
  await open(LIST, { 'GET /office/teams': new Refusal(422, 'ERRO', 'Tente em instantes.') });
  expect(await screen.findByText('Tente em instantes.')).toBeTruthy();
  server.on({ 'GET /office/teams': TEAMS });
  await press('Tentar novamente');
  expect(await screen.findByText('Equipe Cível')).toBeTruthy();
});

test('escritório só para consulta: vê as equipes, sem abrir nem adicionar', async () => {
  await open(LIST, {}, { me: person({ tenant: { readOnly: true } }) });
  expect(await screen.findByText('Equipe Cível')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Adicionar equipe' })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Equipe Cível/ })).toBeNull();
});

test('adiciona uma equipe com as pessoas escolhidas', async () => {
  await open(LIST, { 'POST /office/teams': TEAMS[1] });
  await press('Adicionar equipe');
  await fireEvent.changeText(await screen.findByLabelText('Nome'), ' Equipe Família ');
  await press('Envolvidos, obrigatório');
  await press('Rafael Prado, rafael@exemplo.com.br');
  await press('Carla Mendes, carla@exemplo.com.br');
  await press('Carla Mendes, carla@exemplo.com.br');
  await press('Concluir');
  await press('Salvar');
  expect(await screen.findByText('Equipe adicionada.')).toBeTruthy();
  expect(server.sent('POST /office/teams')[0].body).toEqual({
    name: 'Equipe Família',
    memberIds: ['u-rafael'],
  });
  expect(server.sent('GET /suggest')[0].query.toString()).toBe('type=user&limit=20');
  await waitFor(() => expect(screen).toHavePathname(LIST));
  expect(server.missing).toEqual([]);
});

test('confere o nome e as pessoas, e mostra no campo a recusa do servidor', async () => {
  await open('/configuracoes/equipes/nova', {
    'POST /office/teams': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'name', message: 'Já existe uma equipe com este nome.' }],
    }),
  });
  await press('Salvar');
  expect(await screen.findByText('Obrigatório')).toBeTruthy();
  expect(screen.getByText('Adicione pelo menos uma pessoa')).toBeTruthy();
  expect(server.sent('POST /office/teams')).toEqual([]);
  await fireEvent.changeText(screen.getByLabelText('Nome'), 'Equipe Cível');
  await press('Envolvidos, obrigatório');
  await press('Rafael Prado, rafael@exemplo.com.br');
  await press('Concluir');
  await press('Salvar');
  expect(await screen.findByText('Já existe uma equipe com este nome.')).toBeTruthy();
});

test('na edição, quem foi desativado continua na equipe até ser retirado', async () => {
  await open(LIST, { 'PUT /office/teams/e-civel': TEAMS[0] });
  await press(/^Equipe Cível/);
  // Paulo está inativo: a pesquisa não o traz, mas ele segue na equipe.
  expect(await screen.findByText('Paulo Reis')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Nome'), 'Equipe Cível e Família');
  await press('Remover Carla Mendes');
  await press('Salvar');
  expect(await screen.findByText('Equipe atualizada.')).toBeTruthy();
  expect(server.sent('PUT /office/teams/e-civel')[0].body).toEqual({
    name: 'Equipe Cível e Família',
    memberIds: ['u-paulo'],
  });
});

test('a edição parte de quem está na equipe agora, e não da lista que ficou na tela', async () => {
  await open(LIST, { 'PUT /office/teams/e-civel': TEAMS[0] });
  await screen.findByText('Carla Mendes, Paulo Reis');
  // Outro administrador acabou de trocar as pessoas.
  const members = [{ userId: 'u-rafael', name: 'Rafael Prado' }];
  server.on({ 'GET /office/teams': [{ ...TEAMS[0], members }, TEAMS[1]] });
  await press(/^Equipe Cível/);
  await fireEvent.changeText(await screen.findByLabelText('Nome'), 'Equipe Cível e Família');
  await press('Salvar');
  expect(await screen.findByText('Equipe atualizada.')).toBeTruthy();
  expect(server.sent('PUT /office/teams/e-civel')[0].body).toEqual({
    name: 'Equipe Cível e Família',
    memberIds: ['u-rafael'],
  });
});

test('excluir no fim do formulário fecha a folha, mesmo com alterações', async () => {
  const alert = answerAlert('Excluir');
  await open(LIST, { 'DELETE /office/teams/e-civel': undefined });
  await press(/^Equipe Cível/);
  await fireEvent.changeText(await screen.findByLabelText('Nome'), 'Outro nome');
  server.on({ 'GET /office/teams': [TEAMS[1]] });
  await press('Excluir equipe');
  expect(await screen.findByText('A equipe foi excluída.')).toBeTruthy();
  await waitFor(() => expect(screen).toHavePathname(LIST));
  await waitFor(() => expect(screen.queryByText('Equipe Cível')).toBeNull());
  // Só a pergunta da exclusão: nada sobre alterações não salvas.
  expect(alert.mock.calls.map(([title, message]) => [title, message])).toEqual([
    ['Excluir equipe', 'Os processos com acesso "Equipe" deixarão de estar vinculados a Equipe Cível.'],
  ]);
});

test('a equipe que ainda responde por atividades não é excluída', async () => {
  answerAlert('Excluir');
  await open(LIST, {
    'DELETE /office/teams/e-civel': new Refusal(
      422,
      'TEAM_HAS_OPEN_ACTIVITIES',
      'A equipe é responsável por 3 atividades em aberto. Transfira-as para outro responsável antes de excluir a equipe.',
    ),
  });
  const row = await screen.findByRole('button', { name: /^Equipe Cível/ });
  await fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'Excluir equipe' } });
  expect(await screen.findByText(/responsável por 3 atividades em aberto/)).toBeTruthy();
  expect(screen.getByText('Equipe Cível')).toBeTruthy();
});

test('equipe que não existe mais', async () => {
  await open('/configuracoes/equipes/e-outra');
  expect(await screen.findByText('Registro não encontrado')).toBeTruthy();
});
