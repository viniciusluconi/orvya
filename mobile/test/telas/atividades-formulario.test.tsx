import { focusManager } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { Alert } from 'react-native';
import { pickDocuments } from '@/lib/files';
import { EditActivityScreen, NewActivityScreen } from '@/features/atividades/ActivityFormScreen';
import { openActivityForm } from '@/features/atividades/openActivityForm';
import type { ActivityDetail } from '@/features/atividades/types';
import { activity, detail, event, freezeToday, LOOKUPS, MATTER, page } from '../dados/atividades';
import { chooseFromMenus } from '../menu';
import {
  act,
  fireEvent,
  openScreen,
  person,
  Refusal,
  screen,
  server,
  testRouter,
  waitFor,
  type ServerRequest,
} from '../telas';

jest.mock('@/lib/files', () => ({
  ...jest.requireActual('@/lib/file-rules'),
  pickDocuments: jest.fn(),
  clearOpenedFiles: jest.fn(),
  appendFile: (form: FormData, field: string, file: { name: string }) => form.append(field, file.name),
}));

const SUGGESTIONS = ({ query }: ServerRequest) =>
  query.get('type') === 'consultation'
    ? [{ id: 'c1', label: 'Plano de saúde', sublabel: 'Atendimento', kind: 'CONSULTATION' }]
    : [{ id: 'm1', label: MATTER.title, sublabel: 'Ficha 0003', kind: 'MATTER' }];

const start = (answers: Record<string, unknown> = {}, me?: ReturnType<typeof person>) =>
  openScreen(
    '/agenda',
    { _layout: Stack, 'atividades/nova': NewActivityScreen, 'atividades/[id]/editar': EditActivityScreen },
    { ...LOOKUPS, 'GET /suggest': SUGGESTIONS, ...answers },
    { others: ['agenda', 'atividades/[id]'], me },
  );
const create = async (
  params: Record<string, string>,
  answers: Record<string, unknown> = {},
  me?: ReturnType<typeof person>,
) => {
  await start(answers, me);
  await testRouter.push(`/atividades/nova?${new URLSearchParams(params)}`);
};
const edit = async (source: ActivityDetail, answers: Record<string, unknown> = {}) => {
  await start({ 'GET /activities/a1': source, ...answers });
  await testRouter.push('/atividades/a1/editar');
};

const button = (name: string | RegExp) => screen.findByRole('button', { name });
const press = async (name: string | RegExp) => fireEvent.press(await button(name));
/** O "Salvar" da folha do título, que vem antes do da tela. */
const saveTitle = async () => fireEvent.press((await screen.findAllByRole('button', { name: 'Salvar' }))[0]);
const chooseTitle = async (field: string, name: string) => {
  await press(`${field}, obrigatório`);
  await press(name);
};
const sent = (route: string) => server.sent(route).at(-1) as ServerRequest;
const leftForm = () => waitFor(() => expect(screen).toHavePathname('/agenda'));
/** Escolhe uma opção da lista suspensa aberta. */
const choose = async (name: string) => fireEvent.press(await screen.findByRole('menuitem', { name }));
function alertAnswers(label: string) {
  const asked: string[] = [];
  jest.spyOn(Alert, 'alert').mockImplementation((title, message, buttons) => {
    asked.push([title, message].filter(Boolean).join(' '));
    buttons?.find((option) => option.text === label)?.onPress?.();
  });
  return asked;
}

beforeEach(() => void freezeToday());
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('nova atividade', () => {
  test('prazo: o título traz a observação padrão, e o aviso leva à atividade', async () => {
    await create({ tipo: 'DEADLINE' }, { 'POST /activities': detail(activity({ id: 'novo' })) });
    await chooseTitle('Título do prazo', 'Recurso ordinário');
    expect(screen.getByLabelText('Observações').props.value).toBe('Conferir o preparo e as custas.');
    await press('Data limite, obrigatório');
    await press('Amanhã');
    await fireEvent.changeText(screen.getByLabelText('Antecedência do aviso'), '3');
    await press('Processo');
    await press(`${MATTER.title}, Ficha 0003`);
    await press('Salvar');
    await leftForm();
    expect(sent('POST /activities').body).toEqual({
      type: 'DEADLINE',
      title: 'Recurso ordinário',
      titleItemId: 't-rec',
      description: 'Conferir o preparo e as custas.',
      priority: 0,
      dueDate: '2026-12-23',
      startAt: null,
      endAt: null,
      allDay: false,
      taskListId: null,
      matterId: 'm1',
      consultationId: null,
      responsibleId: 'u-carla',
      responsibleTeamId: null,
      participantIds: [],
      location: null,
      modality: null,
      meetingUrl: null,
      alertAmount: 3,
      alertUnit: 'DAYS',
      recurrenceRule: null,
      recurrenceUntil: null,
    });
    expect(await screen.findByText('Prazo adicionado.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Abrir'));
    expect(screen).toHavePathname('/atividades/novo');
    expect(server.missing).toEqual([]);
  });

  test('indica cada campo que falta e não envia nada', async () => {
    await create({ tipo: 'HEARING' });
    await press('Salvar');
    expect(await screen.findByText('Revise os campos indicados')).toBeTruthy();
    expect(screen.getByText('Título da audiência, Processo')).toBeTruthy();
    expect(screen.getByText('Selecione um título cadastrado.')).toBeTruthy();
    expect(screen.getByText('Obrigatório')).toBeTruthy();
    expect(server.sent('POST /activities')).toHaveLength(0);
    // O erro some quando o campo é preenchido.
    await chooseTitle('Título da audiência', 'Audiência de Conciliação');
    expect(screen.queryByText('Selecione um título cadastrado.')).toBeNull();
  });

  test('evento ligado à origem, de dia inteiro e com repetição', async () => {
    await create(
      { tipo: 'EVENT', data: '2026-12-30', atendimento: 'c1', atendimentoNome: 'Plano de saúde' },
      {
        'POST /activities': detail(event({ id: 'novo' })),
      },
    );
    await chooseTitle('Título do evento', 'Reunião com cliente');
    expect(await screen.findByText('12:30')).toBeTruthy();
    await fireEvent(screen.getByRole('switch', { name: 'Dia inteiro' }), 'valueChange', true);
    expect(screen.queryByText('12:30')).toBeNull();
    await press('Repetição');
    await fireEvent.press(await screen.findByRole('radio', { name: 'A cada 2 semanas' }));
    await press('Aplicar');
    expect(await screen.findByText('A cada 2 semanas')).toBeTruthy();
    await press('Salvar');
    await leftForm();
    expect(sent('POST /activities').body).toMatchObject({
      startAt: '2026-12-30T03:00:00.000Z',
      endAt: '2026-12-30T03:00:00.000Z',
      allDay: true,
      recurrenceRule: 'BIWEEKLY',
      recurrenceUntil: null,
      matterId: null,
      consultationId: 'c1',
    });
  });

  test('audiência virtual pede o link no lugar do endereço', async () => {
    await create(
      { tipo: 'HEARING', data: '2026-12-30', hora: '14:15', processo: 'm1', processoNome: 'Marina' },
      {
        'POST /activities': detail(event({ id: 'novo', type: 'HEARING' })),
      },
    );
    await chooseTitle('Título da audiência', 'Audiência de Conciliação');
    await press('Modalidade');
    await choose('Virtual');
    expect(screen.queryByLabelText('Endereço ou local')).toBeNull();
    await fireEvent.changeText(await screen.findByLabelText('Link'), 'meet.exemplo.com.br');
    await press('Salvar');
    expect(await screen.findByText('Informe um link válido, começando com http:// ou https://')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Link'), 'https://meet.exemplo.com.br/sala');
    await press('Salvar');
    await leftForm();
    expect(sent('POST /activities').body).toMatchObject({
      startAt: '2026-12-30T17:15:00.000Z',
      endAt: null,
      modality: 'VIRTUAL',
      meetingUrl: 'https://meet.exemplo.com.br/sala',
      location: null,
    });
  });

  test('tarefa entra na lista padrão, avisa sobre a fila e aceita uma lista nova', async () => {
    await create(
      { tipo: 'TASK' },
      {
        'POST /activities': detail(activity({ id: 'novo', type: 'TASK' })),
        'POST /task-lists': { id: 'l-nova', name: 'Recursos' },
      },
    );
    await chooseTitle('Título da tarefa', 'Ligar para o cliente');
    expect(await button('Lista de tarefas, obrigatório')).toHaveAccessibilityValue({
      text: 'Lista de tarefas',
    });
    await press('Lista de tarefas, obrigatório');
    await choose('Fila: Triagem');
    expect(
      await screen.findByText('Fila da equipe: a tarefa entra sem responsável até alguém pegar.'),
    ).toBeTruthy();
    await press('Criar nova lista');
    await fireEvent.changeText(await screen.findByLabelText('Nome da lista'), 'Recursos');
    server.on({ 'GET /task-lists': [{ id: 'l-nova', name: 'Recursos', isDefault: false, isQueue: false }] });
    await press('Criar');
    await waitFor(() => expect(sent('POST /task-lists')?.body).toEqual({ name: 'Recursos' }));
    await press('Prioridade, obrigatório');
    await choose('Alta');
    await press('Salvar');
    await leftForm();
    expect(sent('POST /activities').body).toMatchObject({ taskListId: 'l-nova', priority: 3, dueDate: null });
  });

  test('o título proposto e a lista padrão entram juntos quando os dois já estão no aparelho', async () => {
    await create({ tipo: 'TASK', titulo: 'ligar para o cliente' });
    await button('Título da tarefa, obrigatório');
    await press('Cancelar');
    await leftForm();
    // Na segunda abertura, títulos e listas chegam no mesmo instante.
    await testRouter.push('/atividades/nova?tipo=TASK&titulo=ligar+para+o+cliente');
    expect(await button('Título da tarefa, obrigatório')).toHaveAccessibilityValue({
      text: 'Ligar para o cliente',
    });
    expect(await button('Lista de tarefas, obrigatório')).toHaveAccessibilityValue({
      text: 'Lista de tarefas',
    });
  });

  test('escolhe um atendimento mesmo com processos na pesquisa', async () => {
    await create({ tipo: 'TASK' });
    await press('Processo ou atendimento');
    expect(await button(`${MATTER.title}, Ficha 0003`)).toBeTruthy();
    await press('Plano de saúde, Atendimento');
    expect(await screen.findByText('Plano de saúde')).toBeTruthy();
  });

  test('cadastra o título que falta e já o deixa escolhido', async () => {
    await create(
      { tipo: 'DEADLINE', titulo: 'Memoriais' },
      {
        'POST /activity-title-items/DEADLINE': { id: 't-mem', type: 'DEADLINE', name: 'Memoriais' },
      },
    );
    expect(await screen.findByText('Título sugerido: Memoriais.')).toBeTruthy();
    await press('Título do prazo, obrigatório');
    await press('Cadastrar título');
    expect(await screen.findByText('Cadastrar item — Prazo')).toBeTruthy();
    expect(screen.getByLabelText('Título').props.value).toBe('Memoriais');
    await fireEvent.changeText(screen.getByLabelText('Observação padrão'), 'Prazo comum.');
    await saveTitle();
    expect(await screen.findByText('Item cadastrado.')).toBeTruthy();
    expect(sent('POST /activity-title-items/DEADLINE').body).toEqual({
      name: 'Memoriais',
      defaultDescription: 'Prazo comum.',
    });
    await waitFor(() => expect(screen.queryByText('Título sugerido: Memoriais.')).toBeNull());
  });

  test('título repetido volta como erro no campo', async () => {
    await create(
      { tipo: 'DEADLINE' },
      {
        'GET /activity-title-items/DEADLINE': [],
        'POST /activity-title-items/DEADLINE': new Refusal(422, 'VALIDATION_ERROR', 'Revise.', {
          fieldErrors: [{ path: 'name', message: 'Já existe um item com este nome nesta tabela.' }],
        }),
      },
    );
    await press('Título do prazo, obrigatório');
    expect(await screen.findByText('Nenhum título cadastrado')).toBeTruthy();
    await press('Cadastrar título');
    await fireEvent.changeText(await screen.findByLabelText('Título'), 'Contestação');
    await saveTitle();
    expect(await screen.findByText('Já existe um item com este nome nesta tabela.')).toBeTruthy();
  });

  test('a recusa do servidor aparece no campo certo', async () => {
    await create(
      { tipo: 'DEADLINE', data: '2026-12-23', processo: 'm1', processoNome: 'Marina' },
      {
        'POST /activities': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
          fieldErrors: [
            { path: 'matterId', message: 'Processo ou caso não encontrado.' },
            { path: 'responsibleTeamId', message: 'A equipe não tem membros.' },
          ],
        }),
      },
    );
    await chooseTitle('Título do prazo', 'Contestação');
    await press('Salvar');
    expect(await screen.findByText('Processo ou caso não encontrado.')).toBeTruthy();
    expect(screen.getByText('A equipe não tem membros.')).toBeTruthy();
    expect(screen.getByText('Processo, Responsável')).toBeTruthy();
    expect(screen).toHavePathname('/atividades/nova');
  });

  test('sem resposta do servidor, a nova tentativa não cria outra', async () => {
    let lost = true;
    await create(
      { tipo: 'DEADLINE', data: '2026-12-23' },
      {
        'POST /activities': () => {
          if (lost) throw new TypeError('Network request failed');
          return detail(activity({ id: 'segunda' }));
        },
        'GET /activities': page([
          activity({
            id: 'primeira',
            dueDate: '2026-12-23',
            matterId: null,
            matter: null,
            createdAt: '2026-12-22T14:59:00.000Z',
          }),
        ]),
        'GET /activities/primeira': detail(activity({ id: 'primeira' })),
      },
    );
    await chooseTitle('Título do prazo', 'Contestação');
    await press('Salvar');
    expect(
      await screen.findByText('Sem conexão com o servidor. Verifique sua internet e tente novamente.'),
    ).toBeTruthy();
    lost = false;
    await press('Salvar');
    await leftForm();
    expect(server.sent('POST /activities')).toHaveLength(1);
    await fireEvent.press(await screen.findByText('Abrir'));
    expect(screen).toHavePathname('/atividades/primeira');
  });

  test('o que mudou depois do envio sem resposta é gravado na atividade já criada', async () => {
    let lost = true;
    const created = activity({
      id: 'primeira',
      dueDate: '2026-12-23',
      matterId: null,
      matter: null,
      version: 1,
      createdAt: '2026-12-22T14:59:00.000Z',
    });
    await create(
      { tipo: 'DEADLINE', data: '2026-12-23' },
      {
        'POST /activities': () => {
          if (lost) throw new TypeError('Network request failed');
          return detail(activity({ id: 'segunda' }));
        },
        'GET /activities': page([created]),
        'GET /activities/primeira': detail(created),
        'PUT /activities/primeira': detail(created),
      },
    );
    await chooseTitle('Título do prazo', 'Contestação');
    await press('Salvar');
    await screen.findByText('Sem conexão com o servidor. Verifique sua internet e tente novamente.');
    lost = false;
    await press('Data limite, obrigatório');
    await press('Próxima segunda');
    await fireEvent.changeText(screen.getByLabelText('Observações'), 'Juntar a procuração.');
    await press('Salvar');
    await leftForm();
    expect(server.sent('POST /activities')).toHaveLength(1);
    expect(sent('PUT /activities/primeira').body).toEqual({
      dueDate: '2026-12-28',
      description: 'Juntar a procuração.',
    });
    expect(sent('PUT /activities/primeira').headers['If-Match']).toBe('1');
  });

  test('sem as listas, a tarefa oferece buscá-las de novo', async () => {
    await create({ tipo: 'TASK' }, { 'GET /task-lists': new Refusal(422) });
    expect(await screen.findByText('Não foi possível carregar as listas.')).toBeTruthy();
    server.on({ 'GET /task-lists': LOOKUPS['GET /task-lists'] });
    await press('Tentar novamente');
    await waitFor(() => expect(screen.queryByText('Não foi possível carregar as listas.')).toBeNull());
    expect(await button('Lista de tarefas, obrigatório')).toHaveAccessibilityValue({
      text: 'Lista de tarefas',
    });
  });

  test('os anexos vão depois; se falham, a pessoa é levada à atividade criada', async () => {
    chooseFromMenus('Arquivos');
    jest
      .mocked(pickDocuments)
      .mockResolvedValue([
        { uri: 'file:///a.pdf', name: 'inicial.pdf', mime: 'application/pdf', size: 1024 },
      ]);
    await create(
      { tipo: 'DEADLINE', data: '2026-12-23' },
      {
        'POST /activities': detail(activity({ id: 'novo' })),
        'POST /activities/novo/attachments': new Refusal(500, 'ERRO', 'O armazenamento não respondeu.'),
      },
    );
    await chooseTitle('Título do prazo', 'Contestação');
    await press('Adicionar arquivos');
    expect(await screen.findByText('inicial.pdf')).toBeTruthy();
    await press('Salvar');
    await waitFor(() => expect(screen).toHavePathname('/atividades/novo'));
    expect(
      await screen.findByText(
        'Prazo adicionado, mas os anexos não foram enviados: O armazenamento não respondeu.',
      ),
    ).toBeTruthy();
  });

  test('com anexos, avisa uma vez só, depois do envio', async () => {
    chooseFromMenus('Arquivos');
    jest
      .mocked(pickDocuments)
      .mockResolvedValue([
        { uri: 'file:///a.pdf', name: 'inicial.pdf', mime: 'application/pdf', size: 1024 },
      ]);
    let finish = () => {};
    const sending = new Promise<void>((resolve) => (finish = resolve));
    await create(
      { tipo: 'DEADLINE', data: '2026-12-23' },
      {
        'POST /activities': detail(activity({ id: 'novo' })),
        'POST /activities/novo/attachments': async () => {
          await sending;
          return [];
        },
      },
    );
    await chooseTitle('Título do prazo', 'Contestação');
    await press('Adicionar arquivos');
    await screen.findByText('inicial.pdf');
    await press('Salvar');
    expect(await screen.findByText('Enviando anexo…')).toBeTruthy();
    // No meio do envio, "Abrir" tiraria a pessoa do formulário.
    expect(screen.queryByText('Abrir')).toBeNull();
    await act(async () => finish());
    await leftForm();
    expect(await screen.findByText('Prazo adicionado.')).toBeTruthy();
    expect(screen.queryByText('Enviando anexo…')).toBeNull();
    expect(screen.getByText('Abrir')).toBeTruthy();
  });

  test('o perfil que não cria prazos vê o motivo, e o escritório só para consulta também', async () => {
    await create(
      { tipo: 'DEADLINE' },
      {},
      person({ membership: { profile: 'COLLABORATOR', isAdmin: false } as never }),
    );
    expect(await screen.findByText('Seu perfil não permite criar prazos e audiências.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull();
  });

  test('sair com alterações pergunta antes', async () => {
    const asked = alertAnswers('Continuar editando');
    await create({ tipo: 'TASK' });
    await fireEvent.changeText(await screen.findByLabelText('Observações'), 'Rascunho');
    await press('Cancelar');
    expect(asked).toHaveLength(1);
    expect(screen).toHavePathname('/atividades/nova');
  });
});

describe('sugestão de audiência', () => {
  const hearing = {
    title: 'Audiência de conciliação',
    date: '2027-01-14',
    time: '13:30',
    modality: 'PRESENCIAL',
    location: 'Sala 512',
    meetingUrl: null,
    excerpt: 'Designada audiência para 14/01/2027.',
  };

  test('abre preenchida, envia o andamento e avisa quem abriu', async () => {
    const onSaved = jest.fn();
    await start({ 'POST /activities': detail(event({ id: 'nova', type: 'HEARING' })) });
    await act(async () =>
      openActivityForm(
        { type: 'HEARING', movementId: 'mov1', hearing, onSaved },
        { matter: { id: 'm1', label: MATTER.title } },
      ),
    );
    expect(await screen.findByText('Sugestão do tribunal: Audiência de conciliação')).toBeTruthy();
    // O título de mesmo nome na tabela já vem escolhido, sem diferença de maiúsculas.
    expect(await screen.findByText('Audiência de Conciliação')).toBeTruthy();
    await press('Salvar');
    await leftForm();
    expect(sent('POST /activities').body).toMatchObject({
      titleItemId: 't-conc',
      startAt: '2027-01-14T16:30:00.000Z',
      location: 'Sala 512',
      modality: 'PRESENCIAL',
      matterId: 'm1',
      description: 'Andamento do tribunal:\nDesignada audiência para 14/01/2027.',
      sourceMovementId: 'mov1',
    });
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'nova' }));
  });

  test('redesigna a audiência existente só com o que mudou', async () => {
    const existing = event({
      id: 'a1',
      type: 'HEARING',
      title: 'Audiência de Conciliação',
      titleItemId: 't-conc',
      matter: MATTER,
      matterId: 'm1',
      modality: 'PRESENCIAL',
      location: 'Sala 512',
      description: 'Levar a proposta.',
    });
    await start({ 'GET /activities/a1': detail(existing), 'PUT /activities/a1': detail(existing) });
    await act(async () =>
      openActivityForm({ type: 'HEARING', activityId: 'a1', movementId: 'mov1', hearing }),
    );
    await press('Salvar');
    await leftForm();
    expect(sent('PUT /activities/a1').body).toEqual({
      startAt: '2027-01-14T16:30:00.000Z',
      endAt: '2027-01-14T17:30:00.000Z',
      allDay: false,
      sourceMovementId: 'mov1',
    });
  });

  test('sem diferença para a audiência existente, ainda liga o andamento a ela', async () => {
    const existing = event({
      id: 'a1',
      type: 'HEARING',
      title: 'Audiência de Conciliação',
      titleItemId: 't-conc',
      matter: MATTER,
      matterId: 'm1',
      startAt: '2027-01-14T16:30:00.000Z',
      endAt: '2027-01-14T17:30:00.000Z',
    });
    await start({ 'GET /activities/a1': detail(existing), 'PUT /activities/a1': detail(existing) });
    await act(async () =>
      openActivityForm({
        type: 'HEARING',
        activityId: 'a1',
        movementId: 'mov1',
        hearing: { title: existing.title, date: '2027-01-14', time: '13:30' },
      }),
    );
    await press('Salvar');
    await leftForm();
    expect(sent('PUT /activities/a1').body).toEqual({ sourceMovementId: 'mov1' });
  });
});

/** Anexo de outra pessoa: aparece no formulário quando a versão nova da atividade chega. */
const ATTACHED = {
  id: 'f1',
  fileName: 'contrato.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 1024,
  createdAt: '',
};

describe('edição', () => {
  test('envia só o que mudou, com a versão da abertura', async () => {
    await edit(detail(), { 'PUT /activities/a1': detail(activity({ version: 4 })) });
    await fireEvent.changeText(await screen.findByLabelText('Observações'), 'Rever a tese.');
    await press('Salvar');
    await leftForm();
    const request = sent('PUT /activities/a1');
    expect(request.body).toEqual({ description: 'Rever a tese.' });
    expect(request.headers['If-Match']).toBe('3');
    expect(request.query.get('scope')).toBe('this');
    expect(await screen.findByText('Prazo atualizado.')).toBeTruthy();
  });

  test('sem alterações, fecha sem gravar', async () => {
    await edit(detail());
    await press('Salvar');
    await leftForm();
    expect(server.sent('PUT /activities/a1')).toHaveLength(0);
  });

  test('numa série, pergunta o alcance', async () => {
    const offered: (string | undefined)[][] = [];
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons = []) => {
      offered.push(buttons.map(({ text }) => text));
      buttons.find(({ text }) => text === 'Esta e as próximas')?.onPress?.();
    });
    const series = event({ id: 'a1', recurrenceRule: 'WEEKLY' });
    await edit(detail(series), { 'PUT /activities/a1': detail(series) });
    await fireEvent.changeText(await screen.findByLabelText('Endereço ou local'), 'Sala 2');
    await press('Salvar');
    await leftForm();
    expect(offered).toEqual([['Somente esta', 'Esta e as próximas', 'Cancelar']]);
    expect(sent('PUT /activities/a1').query.get('scope')).toBe('following');
    expect(sent('PUT /activities/a1').body).toEqual({
      modality: null,
      location: 'Sala 2',
      meetingUrl: null,
    });
  });

  test('desistir da pergunta deixa o formulário como estava, sem gravar', async () => {
    alertAnswers('Cancelar');
    await edit(detail(event({ id: 'a1', recurrenceRule: 'WEEKLY' })));
    await fireEvent.changeText(await screen.findByLabelText('Endereço ou local'), 'Sala 2');
    await press('Salvar');
    expect(await button('Salvar')).toBeEnabled();
    expect(screen.getByLabelText('Endereço ou local').props.value).toBe('Sala 2');
    expect(server.sent('PUT /activities/a1')).toHaveLength(0);
  });

  test('a repetição só muda no primeiro evento da série', async () => {
    await edit(detail(event({ id: 'a1', recurrenceRule: 'WEEKLY', recurrenceParentId: 'a0' })));
    expect(await button('Repetição')).toBeDisabled();
    expect(screen.getByText('Toda semana. Definida no primeiro evento da série.')).toBeTruthy();
  });

  test('se outra pessoa gravou antes, continuar editando grava só o que mudou por cima da versão nova', async () => {
    const asked = alertAnswers('Continuar editando');
    let first = true;
    await edit(detail(), {
      'PUT /activities/a1': () => {
        if (!first) return detail(activity({ version: 10 }));
        first = false;
        return new Refusal(409, 'VERSION_CONFLICT', 'Recarregue para ver a versão mais recente.');
      },
    });
    await fireEvent.changeText(await screen.findByLabelText('Observações'), 'Meu texto');
    server.on({ 'GET /activities/a1': detail(activity({ priority: 3, version: 9 })) });
    await press('Salvar');
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0]).toContain('Esta atividade foi alterada por outra pessoa.');
    expect(screen.getByLabelText('Observações').props.value).toBe('Meu texto');
    await press('Salvar');
    await leftForm();
    expect(sent('PUT /activities/a1').headers['If-Match']).toBe('9');
    expect(sent('PUT /activities/a1').body).toEqual({ description: 'Meu texto' });
  });

  test('o horário que outra pessoa mudou não volta atrás com a minha alteração', async () => {
    alertAnswers('Continuar editando');
    let first = true;
    // Aberto com uma hora de duração; no meio-tempo, outra pessoa o passou para o dia inteiro.
    const opened = event({ id: 'a1' });
    const changed = event({
      id: 'a1',
      allDay: true,
      startAt: '2026-12-23T03:00:00.000Z',
      endAt: '2026-12-23T03:00:00.000Z',
      dueDate: '2026-12-23',
      version: 9,
    });
    await edit(detail(opened), {
      'PUT /activities/a1': () => {
        if (!first) return detail(changed);
        first = false;
        return new Refusal(409, 'VERSION_CONFLICT', 'Recarregue para ver a versão mais recente.');
      },
    });
    await fireEvent.changeText(await screen.findByLabelText('Observações'), 'Levar o contrato.');
    server.on({ 'GET /activities/a1': detail(changed, { attachments: [ATTACHED] }) });
    await press('Salvar');
    await screen.findByText(ATTACHED.fileName);
    await press('Salvar');
    await leftForm();
    expect(sent('PUT /activities/a1').headers['If-Match']).toBe('9');
    expect(sent('PUT /activities/a1').body).toEqual({ description: 'Levar o contrato.' });
  });

  test('perder a permissão com o formulário aberto não apaga o que foi escrito', async () => {
    await edit(detail(), {
      'PUT /activities/a1': new Refusal(403, 'FORBIDDEN', 'Você não tem permissão para esta ação.'),
    });
    await fireEvent.changeText(await screen.findByLabelText('Observações'), 'Meu texto');
    server.on({
      'GET /activities/a1': detail(activity({ responsibleId: 'u-juliana', version: 4 }), {
        permissions: { canEdit: false, canDelete: false, canComplete: false },
        attachments: [ATTACHED],
      }),
    });
    await act(async () => focusManager.setFocused(false));
    jest.setSystemTime(Date.now() + 60_000);
    await act(async () => focusManager.setFocused(true));
    await screen.findByText(ATTACHED.fileName);
    expect(screen.getByLabelText('Observações').props.value).toBe('Meu texto');
    await press('Salvar');
    expect(await screen.findByText('Você não tem permissão para esta ação.')).toBeTruthy();
    expect(screen.getByLabelText('Observações').props.value).toBe('Meu texto');
  });

  test('se outra pessoa gravou antes, ver a versão atual troca o que estava escrito', async () => {
    alertAnswers('Ver versão atual');
    await edit(detail(), {
      'PUT /activities/a1': new Refusal(
        409,
        'VERSION_CONFLICT',
        'Recarregue para ver a versão mais recente.',
      ),
    });
    await fireEvent.changeText(await screen.findByLabelText('Observações'), 'Meu texto');
    server.on({ 'GET /activities/a1': detail(activity({ description: 'Texto da Juliana', version: 9 })) });
    await press('Salvar');
    await waitFor(() => expect(screen.getByLabelText('Observações').props.value).toBe('Texto da Juliana'));
    // Nada mais a gravar: a folha fecha.
    await press('Salvar');
    await leftForm();
    expect(server.sent('PUT /activities/a1')).toHaveLength(1);
  });

  test('se a versão nova não chega, avisa e mantém o que foi escrito', async () => {
    const asked = alertAnswers('Ver versão atual');
    await edit(detail(), {
      'PUT /activities/a1': new Refusal(
        409,
        'VERSION_CONFLICT',
        'Recarregue para ver a versão mais recente.',
      ),
    });
    await fireEvent.changeText(await screen.findByLabelText('Observações'), 'Meu texto');
    server.on({ 'GET /activities/a1': new Refusal(404, 'NOT_FOUND', 'Atividade não encontrada.') });
    await press('Salvar');
    expect(await screen.findByText('Atividade não encontrada.')).toBeTruthy();
    expect(asked).toHaveLength(0);
    expect(screen.getByLabelText('Observações').props.value).toBe('Meu texto');
  });

  test('atividade que não existe mais mostra o motivo, e o "Cancelar" continua no lugar', async () => {
    await start({ 'GET /activities/a1': new Refusal(404, 'NOT_FOUND', 'Atividade não encontrada.') });
    await testRouter.push('/atividades/a1/editar');
    expect(await screen.findByText('Registro não encontrado')).toBeTruthy();
    await press('Cancelar');
    await leftForm();
  });

  test('quem não pode editar não abre o formulário', async () => {
    await edit(detail(activity(), { permissions: { canEdit: false, canDelete: false, canComplete: true } }));
    expect(await screen.findByText('Você não tem permissão para esta ação.')).toBeTruthy();
  });

  test('tarefa na lista de outra pessoa continua nela', async () => {
    const task = activity({
      type: 'TASK',
      titleItemId: 't-lig',
      taskListId: 'l-de-outra',
      alertAmount: null,
      alertUnit: null,
    });
    await edit(detail(task), { 'PUT /activities/a1': detail(task) });
    expect(await screen.findByText('Lista atual')).toBeTruthy();
    await press('Prioridade, obrigatório');
    await choose('Baixa');
    await press('Salvar');
    await leftForm();
    expect(sent('PUT /activities/a1').body).toEqual({ priority: 1 });
  });
});
