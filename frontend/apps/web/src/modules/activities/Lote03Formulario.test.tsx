import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import { setTimeZone } from '@/lib/format';
import ActivityFormModal from './ActivityFormModal';
import ActivityRecordModal from './ActivityRecordModal';

/** Formulários de atividade e de registro abertos por quem usa outro fuso, outra lista ou uma atividade antiga. */
vi.mock('@/lib/auth', () => ({ useMe: () => ({ user: { id: 'owner', name: 'Responsável' } }) }));
const clients: QueryClient[] = [];

const activity = {
  id: 'a1',
  type: 'EVENT',
  version: 7,
  title: 'Reunião com o cliente',
  titleItemId: null as string | null,
  description: '',
  status: 'OPEN',
  priority: 0,
  dueDate: '2026-12-28' as string | null,
  startAt: '2026-12-28T03:00:00.000Z' as string | null,
  endAt: '2026-12-28T03:00:00.000Z' as string | null,
  allDay: true,
  taskListId: null as string | null,
  responsibleId: 'owner',
  responsibleTeam: null,
  createdById: 'owner',
  participantIds: [],
  matterId: null as string | null,
  matter: null as object | null,
  consultationId: null as string | null,
  consultation: null as object | null,
  location: null,
  modality: null,
  meetingUrl: null,
  alertAmount: null as number | null,
  alertUnit: null as string | null,
  externalEmails: [] as string[],
  recurrenceRule: null as string | null,
  recurrenceUntil: null as string | null,
  recurrenceParentId: null as string | null,
  attachments: [],
  documents: [],
  permissions: { canEdit: true },
};
const task = { ...activity, type: 'TASK', startAt: null, endAt: null, allDay: false, taskListId: 'list' };
const lists = [
  { id: 'list', name: 'Minha lista', isDefault: true },
  { id: 'list2', name: 'Segunda lista', isDefault: false },
];
let current: Record<string, unknown> = activity;
let listsAnswer: Promise<unknown>;

beforeEach(() => {
  listsAnswer = Promise.resolve(lists);
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/activities/a1') return structuredClone(current) as never;
    if (url.startsWith('/activity-title-items/'))
      return [{ id: 'title-item', name: 'Título cadastrado', type: url.split('/').at(-1) }] as never;
    if (url === '/task-lists') return listsAnswer as never;
    if (url === '/lookups/members')
      return [
        { userId: 'owner', name: 'Responsável', status: 'ACTIVE' },
        { userId: 'ana', name: 'Ana', status: 'ACTIVE' },
      ] as never;
    return [] as never;
  });
  vi.spyOn(api, 'put').mockImplementation(async () => structuredClone(current) as never);
  vi.spyOn(api, 'post').mockResolvedValue({ id: 'created' } as never);
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  setTimeZone(null);
  onlineManager.setOnline(true);
});

function client(cached?: object) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(qc);
  if (cached) qc.setQueryData(['activity', 'a1'], cached);
  return qc;
}
function show(Form: typeof ActivityFormModal, kind: string, context: object, qc = client()) {
  render(
    <QueryClientProvider client={qc}>
      <FeedbackProvider>
        <Form kind={kind as never} context={context} onClose={vi.fn()} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}
function edit(value: object, Form = ActivityFormModal, qc = client()) {
  current = value as Record<string, unknown>;
  show(Form, (value as { type: string }).type, { editId: 'a1' }, qc);
}
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
const sent = async (method: 'put' | 'post' = 'put') => {
  await waitFor(() => expect(api[method]).toHaveBeenCalled());
  return vi.mocked(api[method]).mock.calls[0];
};
const field = (name: string) => screen.findByRole<HTMLInputElement>('textbox', { name });
async function pickTitle(name: string) {
  const select = screen.getByRole<HTMLSelectElement>('combobox', { name });
  await waitFor(() => expect(select.disabled).toBe(false));
  fireEvent.pointerDown(select, { button: 0, pointerType: 'mouse' });
  fireEvent.mouseDown(select, { button: 0 });
  fireEvent.click(
    within(await screen.findByRole('menu')).getByRole('menuitemradio', { name: 'Título cadastrado' }),
  );
}

// ---------------- Dia inteiro e fuso ----------------

it.each(['America/Cuiaba', 'America/Manaus', 'America/Noronha', 'America/Sao_Paulo'])(
  'evento de dia inteiro mantém a data ao ser editado em %s',
  async (zone) => {
    setTimeZone(zone);
    edit(activity);
    expect((await field('Data')).value).toBe('28/12/2026');
    save();
    expect((await sent())[1]).toMatchObject({
      allDay: true,
      startAt: '2026-12-28T03:00:00.000Z',
      endAt: '2026-12-28T03:00:00.000Z',
    });
  },
);

it('evento de vários dias mantém os dias, e o novo de dia inteiro cai no dia escolhido em Noronha', async () => {
  setTimeZone('America/Noronha');
  edit({ ...activity, endAt: '2026-12-30T03:00:00.000Z' });
  await field('Data');
  save();
  expect((await sent())[1]).toMatchObject({
    startAt: '2026-12-28T03:00:00.000Z',
    endAt: '2026-12-30T03:00:00.000Z',
  });
  cleanup();
  show(ActivityFormModal, 'EVENT', { date: '2026-12-28' });
  await pickTitle('Título do evento');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Dia inteiro' }));
  save();
  expect((await sent('post'))[1]).toMatchObject({ allDay: true, startAt: '2026-12-28T03:00:00.000Z' });
});

const record = {
  ...activity,
  type: 'RECORD',
  description: '<p>Cliente ligou</p>',
  startAt: '2026-12-10T13:00:00.000Z',
  endAt: null,
  dueDate: null,
  allDay: false,
  matterId: 'm',
  matter: { id: 'm', title: 'Processo', parties: [] },
};
it.each([
  ['America/Cuiaba', '10/12/2026 09:00'],
  ['America/Manaus', '10/12/2026 09:00'],
  ['America/Noronha', '10/12/2026 11:00'],
])('registro com hora mostra a hora de %s e não muda ao ser salvo', async (zone, shown) => {
  setTimeZone(zone);
  edit(record, ActivityRecordModal);
  expect((await field('Data e hora')).value).toBe(shown);
  save();
  expect((await sent())[1]).toMatchObject({ date: '2026-12-10', time: '10:00' });
});

it.each(['America/Cuiaba', 'America/Manaus', 'America/Noronha'])(
  'registro só com a data mantém o dia em %s',
  async (zone) => {
    setTimeZone(zone);
    edit({ ...record, startAt: '2026-12-10T03:00:00.000Z', allDay: true }, ActivityRecordModal);
    expect((await field('Data e hora')).value).toBe('10/12/2026');
    save();
    expect((await sent())[1]).toMatchObject({ date: '2026-12-10', time: null });
  },
);

// ---------------- Registro: versão e texto atual ----------------

it('registro abre com o texto atual, e não com o do cache, e envia a versão que preencheu os campos', async () => {
  edit(
    { ...record, version: 8, description: '<p>texto novo do colega</p>' },
    ActivityRecordModal,
    client(record),
  );
  await screen.findByText('texto novo do colega');
  expect(screen.queryByText('Cliente ligou')).toBeNull();
  save();
  const call = await sent();
  expect(call[1]).toMatchObject({ contentHtml: '<p>texto novo do colega</p>' });
  expect(call[2]).toEqual({ 'If-Match': '8' });
});

it.each([
  ['EVENT', ActivityFormModal, 'Editar evento'],
  ['RECORD', ActivityRecordModal, 'Editar registro'],
] as const)(
  'sem internet, editar %s espera a atividade em vez de abrir uma inclusão',
  async (kind, Form, title) => {
    onlineManager.setOnline(false);
    for (const cached of [undefined, { ...activity, type: kind }]) {
      show(Form, kind, { editId: 'a1' }, client(cached));
      expect(await screen.findByRole('dialog', { name: title })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull();
      cleanup();
    }
  },
);

it.each([
  ['EVENT', ActivityFormModal, activity],
  ['RECORD', ActivityRecordModal, record],
] as const)(
  'editar %s com a cópia do cache mostra a falha da consulta em vez de abrir com o texto velho',
  async (kind, Form, cached) => {
    const answer = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation(async (url, ...rest) => {
      if (url === '/activities/a1') throw new Error('falhou');
      return answer(url, ...rest);
    });
    show(Form, kind, { editId: 'a1' }, client(cached));
    const retry = await screen.findByRole('button', { name: 'Tentar novamente' });
    expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull();
    current = cached;
    vi.mocked(api.get).mockImplementation(answer);
    fireEvent.click(retry);
    await screen.findByRole('button', { name: 'Salvar' });
  },
);

it('falha de uma nova consulta não desmonta o formulário já aberto', async () => {
  const qc = client();
  edit(activity, ActivityFormModal, qc);
  await field('Data');
  vi.mocked(api.get).mockRejectedValue(new Error('falhou'));
  await qc.refetchQueries({ queryKey: ['activity', 'a1'] });
  expect(qc.getQueryState(['activity', 'a1'])?.status).toBe('error');
  expect(screen.getByRole('button', { name: 'Salvar' })).toBeTruthy();
});

// ---------------- Lista de tarefas ----------------

it('tarefa na lista de outra pessoa mostra de quem é a lista e pode vir para a minha', async () => {
  edit({
    ...task,
    taskListId: 'lista-da-ana',
    taskList: { id: 'lista-da-ana', ownerId: 'ana', queueName: null },
  });
  const select = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Lista de tarefas' });
  await waitFor(() =>
    expect([...select.options].map((o) => o.label)).toEqual(['Lista de Ana', 'Minha lista', 'Segunda lista']),
  );
  expect(select.selectedOptions[0].label).toBe('Lista de Ana');
  fireEvent.change(select, { target: { value: 'list' } });
  save();
  expect((await sent())[1]).toMatchObject({ taskListId: 'list' });
});

it('lista escolhida continua escolhida quando as listas chegam depois do formulário', async () => {
  let arrive!: () => void;
  listsAnswer = new Promise((resolve) => (arrive = () => resolve(lists)));
  edit({ ...task, taskListId: 'list2' });
  const select = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Lista de tarefas' });
  arrive();
  await waitFor(() => expect(select.options.length).toBe(2));
  expect(select.selectedOptions[0].label).toBe('Segunda lista');
});

it('tarefa na própria lista não vira a de outra pessoa quando a consulta das listas falha', async () => {
  listsAnswer = Promise.reject(new Error('falhou'));
  listsAnswer.catch(() => undefined);
  edit({ ...task, taskList: { id: 'list', ownerId: 'owner', queueName: null } });
  const select = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Lista de tarefas' });
  await waitFor(() => expect(select.selectedOptions[0].label).toBe('Lista atual'));
});

// ---------------- O que o formulário não pode apagar ----------------

it('tarefa antiga com lembrete mostra o lembrete e o mantém ao salvar', async () => {
  edit({ ...task, alertAmount: 2, alertUnit: 'HOURS' });
  expect(
    (await screen.findByRole<HTMLInputElement>('spinbutton', { name: 'Antecedência do aviso' })).value,
  ).toBe('2');
  save();
  expect((await sent())[1]).toMatchObject({ alertAmount: 2, alertUnit: 'HOURS' });
});

it('prazo com aviso em horas não passa para dias ao ser salvo', async () => {
  edit({
    ...activity,
    type: 'DEADLINE',
    startAt: null,
    endAt: null,
    allDay: false,
    alertAmount: 3,
    alertUnit: 'HOURS',
  });
  await field('Data limite');
  save();
  expect((await sent())[1]).toMatchObject({ alertAmount: 3, alertUnit: 'HOURS' });
});

it('tarefa nova continua sem lembrete', async () => {
  show(ActivityFormModal, 'TASK', { date: '2026-12-28' });
  await screen.findByRole('combobox', { name: 'Lista de tarefas' });
  expect(screen.queryByRole('spinbutton', { name: 'Antecedência do aviso' })).toBeNull();
});

it('tarefa em série mantém o fim da recorrência ao ser salva', async () => {
  edit({ ...task, recurrenceRule: 'MONTHLY', recurrenceUntil: '2027-03-31' });
  await field('Observações');
  save();
  const dialog = await screen.findByRole('dialog', { name: 'Editar tarefa recorrente' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Somente esta' }));
  expect((await sent())[1]).toMatchObject({ recurrenceRule: 'MONTHLY', recurrenceUntil: '2027-03-31' });
});

it('atividade com processo e atendimento mantém os dois ao ser salva', async () => {
  const both = {
    ...task,
    matterId: 'm',
    matter: { id: 'm', title: 'Processo A', parties: [] },
    consultationId: 'c',
    consultation: { id: 'c', subject: 'Consulta inicial' },
  };
  edit(both);
  await screen.findByText('Também ligada ao atendimento “Consulta inicial”.');
  save();
  expect((await sent())[1]).toMatchObject({ matterId: 'm', consultationId: 'c' });
});

it('evento não promete o resumo a pessoas externas e guarda os e-mails que já tinha', async () => {
  edit({ ...activity, externalEmails: ['a@exemplo.com'] });
  await field('Data');
  expect(screen.queryByText('Enviar resumo a pessoas externas')).toBeNull();
  save();
  expect((await sent())[1]).toMatchObject({ externalEmails: ['a@exemplo.com'] });
});

// ---------------- Hora e recorrência ----------------

it('evento com hora exige a hora em vez de ir para a meia-noite', async () => {
  edit(activity);
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Dia inteiro' }));
  save();
  await screen.findByText('Informe o horário do evento.');
  expect(api.put).not.toHaveBeenCalled();
  fireEvent.change(await field('Data e hora'), { target: { value: '281220260900' } });
  save();
  expect((await sent())[1]).toMatchObject({ allDay: false, startAt: '2026-12-28T12:00:00.000Z' });
});

it('recorrência que termina antes do evento é recusada na janela e ao salvar', async () => {
  show(ActivityFormModal, 'EVENT', { date: '2027-01-20', time: '09:00' });
  await pickTitle('Título do evento');
  fireEvent.click(screen.getByRole('button', { name: 'Adicionar recorrência' }));
  let dialog = within(await screen.findByRole('dialog', { name: 'Recorrência do evento' }));
  const until = () => dialog.getByRole('textbox', { name: 'Data final da recorrência' });
  fireEvent.change(until(), { target: { value: '10012027' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
  await dialog.findByText('A repetição não pode terminar antes da data da atividade.');
  fireEvent.change(until(), { target: { value: '27012027' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
  await screen.findByText(/até 27\/01\/2027/);
  // O evento passa para depois do fim da repetição.
  fireEvent.change(await field('Data e hora'), { target: { value: '100220270900' } });
  save();
  await screen.findByText('A repetição não pode terminar antes da data da atividade.');
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.change(await field('Data e hora'), { target: { value: '200120270900' } });
  save();
  expect((await sent('post'))[1]).toMatchObject({ recurrenceUntil: '2027-01-27' });
});

const series = {
  ...activity,
  recurrenceRule: 'WEEKLY',
  recurrenceUntil: '2027-01-30',
  recurrenceParentId: 'a0',
};
it('mudar a recorrência vale para a série: não oferece "Somente esta" e diz o que ficou como estava', async () => {
  edit(series);
  await field('Data');
  vi.mocked(api.put).mockResolvedValue({
    ...series,
    following: { changed: 1, removed: 0, created: 0, kept: 2 },
  } as never);
  fireEvent.click(screen.getByRole('button', { name: 'Alterar' }));
  const recurrence = within(await screen.findByRole('dialog', { name: 'Recorrência do evento' }));
  fireEvent.change(recurrence.getByRole('textbox', { name: 'Data final da recorrência' }), {
    target: { value: '20022027' },
  });
  fireEvent.click(recurrence.getByRole('button', { name: 'Salvar' }));
  await screen.findByText(/até 20\/02\/2027/);
  save();
  const dialog = within(await screen.findByRole('dialog', { name: 'Editar evento recorrente' }));
  expect(dialog.queryByRole('button', { name: 'Somente esta' })).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: 'Esta e as próximas' }));
  expect((await sent())[0]).toBe('/activities/a1?scope=following');
  await screen.findByText(/2 das próximas ocorrências ficaram como estavam/);
});

it('a última ocorrência depois do fim da série continua editável', async () => {
  edit({ ...series, recurrenceUntil: '2026-12-20' });
  await field('Data');
  save();
  fireEvent.click(await screen.findByRole('button', { name: 'Somente esta' }));
  expect((await sent())[0]).toBe('/activities/a1?scope=this');
});

it.each([
  ['evento', series, 'Data', '100220270900'],
  [
    'tarefa',
    { ...task, recurrenceRule: 'WEEKLY', recurrenceUntil: '2027-01-30', recurrenceParentId: 'a0' },
    'Data',
    '10022027',
  ],
] as const)(
  'série de %s levada para depois do próprio fim mostra a recusa na tela',
  async (noun, value, name, typed) => {
    vi.mocked(api.put).mockRejectedValue(
      new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [
          { path: 'recurrenceUntil', message: 'A repetição não pode terminar antes da data da atividade.' },
        ],
      }),
    );
    edit(value);
    fireEvent.change(await field(name), { target: { value: typed } });
    save();
    const dialog = await screen.findByRole('dialog', { name: `Editar ${noun} recorrente` });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Esta e as próximas' }));
    await screen.findByText('A repetição não pode terminar antes da data da atividade.');
  },
);
