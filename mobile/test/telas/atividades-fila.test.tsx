import { Alert } from 'react-native';
import { activity, MEMBERS, page, QUEUE, TASK_LIST, TEAMS } from '../dados/filas';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { QueueScreen } from '@/features/atividades/filas/QueueScreen';

const waiting = (id: string) =>
  activity(id, {
    responsibleId: null,
    responsibleTeamId: 't-triagem',
    responsibleTeam: { id: 't-triagem', name: 'Triagem' },
    taskListId: 'q1',
  });

const TASKS = page([waiting('a1'), waiting('a2'), activity('a3'), activity('a4', { status: 'DONE' })]);

const open = (
  answers: Record<string, unknown> = {},
  { id = 'q1', me }: { id?: string; me?: ReturnType<typeof person> } = {},
) =>
  openScreen(
    `/filas/${id}`,
    { 'filas/[id]': QueueScreen },
    {
      'GET /task-lists': [TASK_LIST, QUEUE],
      'GET /activities': TASKS,
      'GET /lookups/members': MEMBERS,
      'GET /lookups/teams': TEAMS,
      ...answers,
    },
    { me, others: ['atividades/[id]/index'] },
  );

function answerAlert(label: string) {
  const asked: string[] = [];
  jest.spyOn(Alert, 'alert').mockImplementation((title, message, buttons) => {
    asked.push(`${title} ${message}`);
    buttons?.find((button) => button.text === label)?.onPress?.();
  });
  return asked;
}

afterEach(() => jest.restoreAllMocks());

test('separa o que espera responsável do que já tem, sem repetir', async () => {
  await open();
  expect(await screen.findByText('Sem responsável (2)')).toBeTruthy();
  expect(screen.getByText('Com responsável (1)')).toBeTruthy();
  expect(screen.getByText('Concluídas (1)')).toBeTruthy();
  expect(screen.getAllByText('Atividade a1')).toHaveLength(1);
  expect(
    screen.getByText('Fila da equipe Triagem. As tarefas ficam sem responsável até alguém pegar.'),
  ).toBeTruthy();
  expect(Object.fromEntries(server.sent('GET /activities')[0].query)).toEqual({
    types: 'TASK',
    taskListId: 'q1',
    limit: '50',
  });
  expect(server.missing).toEqual([]);
});

test('pegar passa a tarefa para a pessoa e atualiza a fila', async () => {
  await open({
    'POST /activities/a1/claim': () => {
      server.on({
        'GET /activities': page([waiting('a2'), activity('a1'), activity('a3')]),
        'GET /task-lists': [{ ...QUEUE, unassignedCount: 1 }],
      });
      return activity('a1');
    },
  });
  await fireEvent.press(await screen.findByLabelText('Pegar Atividade a1'));
  expect(await screen.findByText('A tarefa é sua agora.')).toBeTruthy();
  expect(await screen.findByText('Sem responsável (1)')).toBeTruthy();
  expect(screen.queryByLabelText('Pegar Atividade a1')).toBeNull();
  expect(server.sent('POST /activities/a1/claim')).toHaveLength(1);
});

test('se outra pessoa pegou antes, avisa e busca a fila de novo', async () => {
  await open({
    'POST /activities/a1/claim': new Refusal(409, 'QUEUE_TAKEN', 'Alguém já pegou esta tarefa.'),
  });
  await fireEvent.press(await screen.findByLabelText('Pegar Atividade a1'));
  expect(await screen.findByText('Alguém já pegou esta tarefa.')).toBeTruthy();
  await waitFor(() => expect(server.sent('GET /activities')).toHaveLength(2));
  await waitFor(() => expect(screen.getByLabelText('Pegar Atividade a1')).toBeEnabled());
});

test('atribuir oferece os membros ativos da equipe e mostra o motivo de uma recusa', async () => {
  await open({
    'POST /activities/a2/assign': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [
        { path: 'userId', message: 'Este membro não vê a tarefa (processo ou atendimento restrito).' },
      ],
    }),
  });
  await fireEvent.press(await screen.findByLabelText('Atribuir Atividade a2'));
  expect(await screen.findByRole('button', { name: 'Carla Mendes (eu)' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Lia Prado' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Bruno Teles' }));
  expect(
    await screen.findByText('Este membro não vê a tarefa (processo ou atendimento restrito).'),
  ).toBeTruthy();
  expect(server.sent('POST /activities/a2/assign')[0].body).toEqual({ userId: 'u-bruno' });

  server.on({ 'POST /activities/a2/assign': activity('a2') });
  await waitFor(() => expect(screen.getByLabelText('Atribuir Atividade a2')).toBeEnabled());
  await fireEvent.press(screen.getByLabelText('Atribuir Atividade a2'));
  await fireEvent.press(await screen.findByRole('button', { name: 'Bruno Teles' }));
  expect(await screen.findByText('Tarefa passada para Bruno Teles.')).toBeTruthy();
});

test('o rodízio pergunta antes e diz quantas tarefas foram distribuídas', async () => {
  const asked = answerAlert('Distribuir');
  await open({ 'POST /task-lists/q1/distribute': { assigned: 2, byUser: [] } });
  await fireEvent.press(await screen.findByText('Distribuir em rodízio'));
  expect(asked).toEqual([
    'Distribuir as tarefas? As 2 tarefas sem responsável vão para os membros da equipe, uma de cada vez.',
  ]);
  expect(await screen.findByText('2 tarefas distribuídas em rodízio.')).toBeTruthy();
  expect(server.sent('POST /task-lists/q1/distribute')).toHaveLength(1);
});

test('desistir do rodízio não distribui nada', async () => {
  answerAlert('Cancelar');
  await open();
  await fireEvent.press(await screen.findByText('Distribuir em rodízio'));
  expect(server.sent('POST /task-lists/q1/distribute')).toEqual([]);
});

test('sem nada esperando, o rodízio fica desligado', async () => {
  await open({
    'GET /task-lists': [{ ...QUEUE, unassignedCount: 0 }],
    'GET /activities': page([activity('a3')]),
  });
  expect(await screen.findByText('Nenhuma tarefa sem responsável.')).toBeTruthy();
  expect(screen.getByLabelText('Distribuir em rodízio')).toBeDisabled();
});

test('o membro que não gerencia a fila só pega', async () => {
  await open(
    { 'GET /task-lists': [{ ...QUEUE, canManage: false }] },
    { me: person({ membership: { profile: 'AUTONOMOUS_LAWYER', isAdmin: false } }) },
  );
  expect(await screen.findByLabelText('Pegar Atividade a1')).toBeTruthy();
  expect(screen.queryByLabelText('Atribuir Atividade a1')).toBeNull();
  expect(screen.queryByText('Distribuir em rodízio')).toBeNull();
});

test('quem gerencia sem ser da equipe atribui, mas não pega', async () => {
  await open({ 'GET /lookups/teams': [{ ...TEAMS[0], memberIds: ['u-bruno'] }] });
  expect(await screen.findByLabelText('Atribuir Atividade a1')).toBeTruthy();
  expect(screen.queryByLabelText('Pegar Atividade a1')).toBeNull();
});

test('em escritório só para consulta a fila não tem ações', async () => {
  await open({}, { me: person({ tenant: { readOnly: true } }) });
  expect(await screen.findByText('Atividade a1')).toBeTruthy();
  expect(screen.queryByText('Pegar')).toBeNull();
  expect(screen.queryByText('Atribuir')).toBeNull();
  expect(screen.queryByText('Distribuir em rodízio')).toBeNull();
});

test('busca sozinha as páginas seguintes até mostrar tudo o que espera responsável', async () => {
  await open({
    'GET /activities': ({ query }: { query: URLSearchParams }) =>
      query.get('cursor') ? page([waiting('a2')]) : page([activity('a3'), waiting('a1')], 'c2'),
  });
  expect(await screen.findByText('Sem responsável (2)')).toBeTruthy();
  expect(server.sent('GET /activities')[1].query.get('cursor')).toBe('c2');
});

test('uma lista de tarefas abre pelo mesmo endereço, sem as partes da fila', async () => {
  await open({ 'GET /activities': page([waiting('a1'), activity('a3')]) }, { id: 'l1' });
  expect(await screen.findByText('Em aberto (2)')).toBeTruthy();
  expect(screen.queryByText(/Fila da equipe/)).toBeNull();
  expect(screen.queryByText('Pegar')).toBeNull();
});

test('fila sem tarefas tem o texto do web', async () => {
  await open({ 'GET /activities': page([]) });
  expect(await screen.findByText('Nenhuma tarefa nesta lista.')).toBeTruthy();
});

test('fila que não existe mais, ou de outra equipe, explica', async () => {
  await open({}, { id: 'apagada' });
  expect(await screen.findByText('Fila não encontrada')).toBeTruthy();
});

test('a falha ao carregar oferece tentar de novo', async () => {
  await open({ 'GET /activities': new Refusal(422) });
  const retry = await screen.findByText('Tentar novamente');
  server.on({ 'GET /activities': TASKS });
  await fireEvent.press(retry);
  expect(await screen.findByText('Sem responsável (2)')).toBeTruthy();
});
