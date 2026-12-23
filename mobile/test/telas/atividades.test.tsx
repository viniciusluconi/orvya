import { ActionSheetIOS, Alert } from 'react-native';
import { activity, detail, event, freezeToday, LOOKUPS, MATTER, page, record } from '../dados/atividades';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { ActivitiesPanel } from '@/features/atividades/ActivitiesPanel';
import type { Activity } from '@/features/atividades/types';

/** Linha da atividade e lista de um processo, onde ela aparece com todas as situações. */
const Panel = () => <ActivitiesPanel matterId="m1" />;
const open = (
  items: Activity[] | Refusal,
  answers: Record<string, unknown> = {},
  options: { me?: ReturnType<typeof person> } = {},
) =>
  openScreen(
    '/processos/m1',
    { 'processos/[id]/index': Panel },
    { ...LOOKUPS, 'GET /activities': Array.isArray(items) ? page(items) : items, ...answers },
    { others: ['atividades/[id]', 'atividades/[id]/editar'], ...options },
  );

/** Escolhe um item do próximo menu e guarda o que cada menu mostrou. */
function menuAnswers(label: string) {
  const shown: string[][] = [];
  jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((options, callback) => {
    shown.push(options.options);
    callback(options.options.indexOf(label));
  });
  return shown;
}
function alertAnswers(label: string) {
  const asked: string[] = [];
  jest.spyOn(Alert, 'alert').mockImplementation((title, message, buttons) => {
    asked.push([title, message].filter(Boolean).join(' '));
    buttons?.find((button) => button.text === label)?.onPress?.();
  });
  return asked;
}
const row = (name: RegExp | string) => screen.findByRole('button', { name });

beforeEach(() => void freezeToday());
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('mostra a atividade com data, atraso e pessoas, e abre o detalhe ao tocar', async () => {
  await open([
    activity({ dueDate: '2026-12-10', overdue: true, participantIds: ['u-carla'] }),
    event({ matter: MATTER, matterId: 'm1' }),
  ]);
  const late = await row(/^Prazo: Contestação, atrasada, 10\/12\/2026, responsável: Rafael Costa$/);
  expect(screen.getByText('10/12/2026')).toBeTruthy();
  expect(screen.getByText('Hoje, 22 Dez 2026 · 14:30 – 15:30')).toBeTruthy();
  expect(screen.getByLabelText('Você, Rafael Costa')).toBeTruthy();
  // Dentro do processo, o nome dele não se repete em cada linha.
  expect(screen.queryByText(MATTER.title)).toBeNull();
  await fireEvent.press(late);
  expect(screen).toHavePathname('/atividades/a1');
  expect(server.missing).toEqual([]);
});

test('separa em aberto, concluídas e canceladas, com as encerradas recolhidas', async () => {
  await open([
    activity(),
    activity({
      id: 'a2',
      title: 'Réplica',
      status: 'DONE',
      completionResult: 'Protocolada.',
      completedById: 'u-rafael',
      completedAt: '2026-12-21T18:00:00.000Z',
    }),
    activity({ id: 'a3', title: 'Agravo', status: 'CANCELED' }),
  ]);
  expect(await row('Em aberto (1)')).toBeExpanded();
  expect(screen.queryByText('Réplica')).toBeNull();
  await fireEvent.press(await row('Concluídas (1)'));
  expect(screen.getByText('Réplica')).toBeTruthy();
  expect(screen.getByText('Concluída')).toBeTruthy();
  expect(screen.getByText(/Protocolada\. \(Rafael Costa às 21\/12\/2026 15:00\)/)).toBeTruthy();
  await fireEvent.press(await row('Canceladas (1)'));
  expect(screen.getByText('Cancelada')).toBeTruthy();
});

test('busca todas as páginas, porque os grupos mostram o total', async () => {
  await open([], {
    'GET /activities': ({ query }: { query: URLSearchParams }) =>
      query.get('cursor')
        ? page([activity({ id: 'a2', title: 'Réplica' })])
        : page([activity()], { nextCursor: 'seguinte' }),
  });
  expect(await row('Em aberto (2)')).toBeTruthy();
  const [first] = server.sent('GET /activities');
  expect(Object.fromEntries(first.query)).toEqual({
    matterId: 'm1',
    status: 'ALL',
    sort: 'dueDate:asc',
    limit: '100',
  });
});

test('uma página que falha não deixa os totais curtos em silêncio', async () => {
  await open([], {
    'GET /activities': ({ query }: { query: URLSearchParams }) =>
      query.get('cursor') ? new Refusal(422) : page([activity()], { nextCursor: 'seguinte' }),
  });
  expect(await screen.findByText('Não foi possível carregar mais itens.')).toBeTruthy();
  server.on({
    'GET /activities': ({ query }: { query: URLSearchParams }) =>
      query.get('cursor')
        ? page([activity({ id: 'a2', title: 'Réplica' })])
        : page([activity()], { nextCursor: 'seguinte' }),
  });
  await fireEvent.press(await row('Tentar novamente'));
  expect(await row('Em aberto (2)')).toBeTruthy();
});

test('processo sem atividades e falha ao carregar', async () => {
  await open([]);
  expect(await screen.findByText('Nenhuma atividade neste processo')).toBeTruthy();
});

test('falha ao carregar oferece tentar de novo', async () => {
  await open(new Refusal(500, 'ERRO_INTERNO', 'Falha interna.'));
  // As falhas do servidor são repetidas sozinhas antes de aparecerem.
  expect(await screen.findByText('Falha interna.', {}, { timeout: 12_000 })).toBeTruthy();
  server.on({ 'GET /activities': page([activity()]) });
  await fireEvent.press(await row('Tentar novamente'));
  expect(await screen.findByText('Contestação')).toBeTruthy();
}, 15_000);

test('conclui pelo círculo, com o resultado, e só então atualiza a lista', async () => {
  await open([activity()], {
    'POST /activities/a1/complete': detail(
      activity({ status: 'DONE', completionResult: 'Protocolada.', version: 4 }),
    ),
  });
  await fireEvent.press(await row('Concluir prazo'));
  await fireEvent.changeText(await screen.findByLabelText('Resultado'), '  Protocolada.  ');
  server.on({ 'GET /activities': page([]) });
  await fireEvent.press(await row('Concluir'));
  expect(await screen.findByText('Atividade concluída.')).toBeTruthy();
  expect(server.sent('POST /activities/a1/complete')[0].body).toEqual({ result: 'Protocolada.' });
  expect(await screen.findByText('Nenhuma atividade neste processo', {}, { timeout: 4000 })).toBeTruthy();
});

test('mantém o que foi escrito quando a conclusão falha', async () => {
  await open([activity()], {
    'POST /activities/a1/complete': new Refusal(403, 'FORBIDDEN', 'Você não tem permissão para esta ação.'),
  });
  await fireEvent.press(await row('Concluir prazo'));
  await fireEvent.changeText(await screen.findByLabelText('Resultado'), 'Protocolada.');
  await fireEvent.press(await row('Concluir'));
  expect(
    await screen.findByText(
      'Você não tem permissão para esta ação. O resultado e os documentos foram mantidos. Se a conexão caiu, confira a atividade antes de tentar de novo.',
    ),
  ).toBeTruthy();
  expect(screen.getByLabelText('Resultado').props.value).toBe('Protocolada.');
});

test('se outra pessoa concluiu antes, o resultado escrito não some em silêncio', async () => {
  await open([activity()], {
    // O servidor responde com sucesso e mantém o resultado de quem chegou primeiro.
    'POST /activities/a1/complete': detail(
      activity({ status: 'DONE', completionResult: 'Feito pela Juliana.', version: 5 }),
    ),
  });
  await fireEvent.press(await row('Concluir prazo'));
  await fireEvent.changeText(await screen.findByLabelText('Resultado'), 'Protocolo 77.');
  await fireEvent.press(await row('Concluir'));
  expect(await screen.findByText('Esta atividade já tinha sido concluída')).toBeTruthy();
  expect(screen.getByLabelText('Resultado').props.value).toBe('Protocolo 77.');
  expect(screen.queryByText('Atividade concluída.')).toBeNull();
  expect(server.sent('POST /activities/a1/complete')).toHaveLength(1);
});

test('pergunta antes de reabrir', async () => {
  const asked = alertAnswers('Reabrir');
  await open([activity({ type: 'TASK', status: 'DONE' })], {
    'POST /activities/a1/reopen': detail(activity({ type: 'TASK', version: 4 })),
  });
  await fireEvent.press(await row('Concluídas (1)'));
  await fireEvent.press(await row('Marcar como não concluída'));
  expect(asked).toEqual(['Deseja reabrir esta tarefa? "Contestação" voltará para as atividades em aberto.']);
  expect(await screen.findByText('Atividade reaberta.')).toBeTruthy();
});

describe('menu do toque longo', () => {
  const longPress = async () => fireEvent(await row(/^Prazo: Contestação/), 'longPress');

  test('oferece as ações do coordenador', async () => {
    const shown = menuAnswers('Editar');
    await open([activity()]);
    await longPress();
    expect(shown).toEqual([
      [
        'Concluir prazo',
        'Reagendar',
        'Alterar responsável',
        'Editar',
        'Cancelar prazo',
        'Excluir',
        'Cancelar',
      ],
    ]);
    expect(screen).toHavePathname('/atividades/a1/editar');
  });

  test('reagenda para amanhã', async () => {
    menuAnswers('Reagendar');
    await open([activity()], { 'POST /activities/a1/reschedule': detail(activity({ version: 4 })) });
    await longPress();
    await fireEvent.press(await row('Amanhã'));
    await fireEvent.press(await row('Reagendar'));
    expect(await screen.findByText('Atividade atualizada.')).toBeTruthy();
    expect(server.sent('POST /activities/a1/reschedule')[0].body).toEqual({
      preset: 'DATE',
      date: '2026-12-23',
    });
  });

  test('a recusa por outro campo diz o que falta e leva à edição', async () => {
    menuAnswers('Reagendar');
    // Tarefa criada por uma publicação, sem lista: o servidor não aceita nem a data nova.
    await open([activity({ type: 'TASK' })], {
      'POST /activities/a1/reschedule': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'taskListId', message: 'Obrigatório' }],
      }),
    });
    await fireEvent(await row(/^Tarefa: Contestação/), 'longPress');
    await fireEvent.press(await row('Amanhã'));
    await fireEvent.press(await row('Reagendar'));
    expect(await screen.findByText('Antes, falta preencher: Lista de tarefas.')).toBeTruthy();
    await fireEvent.press(await screen.findByText('Editar'));
    expect(screen).toHavePathname('/atividades/a1/editar');
  });

  test('passa para uma equipe', async () => {
    menuAnswers('Alterar responsável');
    await open([activity()], { 'PATCH /activities/a1/quick': detail(activity({ version: 4 })) });
    await longPress();
    // Equipe sem membros não pode responder pela atividade.
    expect(await row('Equipe Trabalhista, 2 membros')).toBeTruthy();
    expect(screen.queryByText('Equipe Nova')).toBeNull();
    expect(screen.queryByText('André Castro')).toBeNull();
    expect(await row('Rafael Costa')).toBeSelected();
    await fireEvent.press(await row('Equipe Trabalhista, 2 membros'));
    expect(await screen.findByText('Atividade atualizada.')).toBeTruthy();
    expect(server.sent('PATCH /activities/a1/quick')[0].body).toEqual({ responsibleTeamId: 'eq-trab' });
  });

  test('cancela com o motivo, num diálogo sem dois "Cancelar"', async () => {
    menuAnswers('Cancelar prazo');
    await open([activity()], {
      'POST /activities/a1/cancel': detail(
        activity({ status: 'CANCELED', completionResult: 'Acordo homologado.', version: 4 }),
      ),
    });
    await longPress();
    expect(await row('Voltar')).toBeTruthy();
    await fireEvent.changeText(await screen.findByLabelText('Motivo'), 'Acordo homologado.');
    await fireEvent.press(await row('Cancelar prazo'));
    expect(await screen.findByText('Atividade cancelada.')).toBeTruthy();
    expect(server.sent('POST /activities/a1/cancel')[0].body).toEqual({ result: 'Acordo homologado.' });
  });

  test('exclui e desfaz', async () => {
    menuAnswers('Excluir');
    const asked = alertAnswers('Excluir mesmo assim');
    await open([activity()], {
      'DELETE /activities/a1': { deleted: 1 },
      'POST /activities/a1/restore': detail(),
    });
    await longPress();
    expect(asked).toEqual([
      'Deseja excluir esta atividade? A atividade ficará na lixeira por 30 dias e poderá ser restaurada.',
    ]);
    await fireEvent.press(await screen.findByText('Desfazer'));
    expect(await screen.findByText('Ação desfeita.')).toBeTruthy();
    expect(server.sent('POST /activities/a1/restore')).toHaveLength(1);
  });

  test('numa série, pergunta se a exclusão vale para as próximas', async () => {
    const shown: string[][] = [];
    jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((options, callback) => {
      shown.push(options.options);
      callback(options.options.indexOf(shown.length === 1 ? 'Excluir' : 'Excluir esta e as próximas'));
    });
    await open([activity({ recurrenceParentId: 'a0', recurrenceRule: 'WEEKLY' })], {
      'DELETE /activities/a1': { deleted: 9 },
    });
    await longPress();
    expect(shown[1]).toEqual(['Excluir somente esta', 'Excluir esta e as próximas', 'Cancelar']);
    expect(await screen.findByText('9 atividades foram excluídas.')).toBeTruthy();
    expect(server.sent('DELETE /activities/a1')[0].query.get('scope')).toBe('following');
    // As demais datas não voltam uma a uma: não há o que desfazer.
    expect(screen.queryByText('Desfazer')).toBeNull();
  });

  test('encerrar a série na última data também não oferece desfazer', async () => {
    let menus = 0;
    jest
      .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
      .mockImplementation((options, callback) =>
        callback(options.options.indexOf(++menus === 1 ? 'Excluir' : 'Excluir esta e as próximas')),
      );
    await open([activity({ recurrenceParentId: 'a0', recurrenceRule: 'WEEKLY' })], {
      'DELETE /activities/a1': { deleted: 1 },
    });
    await longPress();
    expect(await screen.findByText('A atividade foi excluída.')).toBeTruthy();
    expect(screen.queryByText('Desfazer')).toBeNull();
  });

  test('avisa que, sem o primeiro evento, a série para de criar datas', async () => {
    const messages: (string | undefined)[] = [];
    jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((options, callback) => {
      messages.push(options.message);
      if (messages.length === 1) callback(options.options.indexOf('Excluir'));
    });
    await open([activity({ recurrenceRule: 'WEEKLY' })]);
    await longPress();
    expect(messages[1]).toContain('Este é o primeiro evento da série');
  });
});

test('quem não pode mexer na atividade só consulta', async () => {
  const shown = menuAnswers('Excluir');
  await open(
    [activity()],
    {},
    { me: person({ membership: { profile: 'SUPERVISED_LAWYER', isAdmin: false } as never }) },
  );
  const line = await row(/^Prazo: Contestação/);
  expect(screen.queryByRole('button', { name: 'Concluir prazo' })).toBeNull();
  await fireEvent(line, 'longPress');
  expect(shown).toEqual([]);
});

test('escritório só para consulta não oferece nenhuma ação', async () => {
  await open([activity()], {}, { me: person({ tenant: { readOnly: true } }) });
  const line = await row(/^Prazo: Contestação/);
  expect(screen.queryByRole('button', { name: 'Concluir prazo' })).toBeNull();
  expect(line.props.accessibilityActions ?? []).toEqual([]);
});

test('o registro mostra quem inseriu e não se conclui', async () => {
  const shown = menuAnswers('Editar');
  await open([record()]);
  const line = await row(/^Registro: Cliente confirmou os documentos/);
  expect(await screen.findByText('Registrado por Carla Mendes em 01/12/2026 às 09:00')).toBeTruthy();
  expect(screen.getByText('21/12/2026 · 15:20')).toBeTruthy();
  await fireEvent(line, 'longPress');
  expect(shown).toEqual([['Editar', 'Excluir', 'Cancelar']]);
});

test('o VoiceOver tem as mesmas ações do gesto e do toque longo', async () => {
  await open([activity()], { 'POST /activities/a1/complete': detail(activity({ status: 'DONE' })) });
  const line = await row(/^Prazo: Contestação/);
  expect(line.props.accessibilityActions.map((action: { label: string }) => action.label)).toEqual([
    'Concluir prazo',
    'Reagendar',
    'Alterar responsável',
    'Editar',
    'Cancelar prazo',
    'Excluir',
  ]);
  await fireEvent(line, 'accessibilityAction', { nativeEvent: { actionName: 'Concluir prazo' } });
  await waitFor(() => expect(screen.getByLabelText('Resultado')).toBeTruthy());
});
