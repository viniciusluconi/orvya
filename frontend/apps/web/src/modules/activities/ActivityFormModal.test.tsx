import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { combineDateTime } from '@/lib/format';
import ActivityFormModal from './ActivityFormModal';
import { detectCourtHearing } from '@orvya/shared';

vi.mock('@/lib/auth', () => ({ useMe: () => ({ user: { id: 'owner', name: 'Responsável' } }) }));
const clients: QueryClient[] = [];

beforeEach(() => {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url.startsWith('/activity-title-items/'))
      return [{ id: 'title-item', name: 'Título cadastrado', type: url.split('/').at(-1) }] as never;
    if (url === '/task-lists') return [{ id: 'list', name: 'Minha lista', isDefault: true }] as never;
    return [] as never;
  });
  vi.spyOn(api, 'post').mockResolvedValue({ id: 'created' });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

function open(
  kind: 'TASK' | 'EVENT' | 'DEADLINE' | 'HEARING',
  context: Record<string, unknown> = { date: '2026-12-01', matterId: 'matter', matterLabel: 'Processo' },
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(qc);
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={qc}>
      <FeedbackProvider>
        <ActivityFormModal kind={kind} context={context} onClose={onClose} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return onClose;
}

/** Abre a lista do `Select` pelo mouse e escolhe a opção no menu compartilhado, que grava no `<select>`. */
async function choose(select: HTMLElement, option: string) {
  fireEvent.pointerDown(select, { button: 0, pointerType: 'mouse' });
  fireEvent.mouseDown(select, { button: 0 });
  const menu = await screen.findByRole('menu');
  fireEvent.click(within(menu).getByRole('menuitemradio', { name: option }));
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
}

it.each([
  ['TASK', 'Título da tarefa'],
  ['EVENT', 'Título do evento'],
  ['DEADLINE', 'Título do prazo'],
  ['HEARING', 'Título da audiência'],
] as const)('salva %s com o título escolhido no catálogo', async (type, label) => {
  const closed = open(type);
  const select = screen.getByRole('combobox', { name: label });
  await waitFor(() => expect((select as HTMLSelectElement).disabled).toBe(false));
  expect(screen.queryByRole('textbox', { name: label })).toBeNull();
  await choose(select, 'Título cadastrado');
  // Sem o campo "Até": só o início; o evento novo termina 30 minutos depois.
  expect(screen.queryByRole('textbox', { name: 'Data e hora de término' })).toBeNull();
  if (type === 'EVENT') {
    const start = screen.getByRole('textbox', { name: 'Data e hora' }) as HTMLInputElement;
    expect(start.placeholder).toBe('dd/mm/aaaa hh:mm');
    fireEvent.change(start, { target: { value: '011220260900' } });
    expect(start.value).toBe('01/12/2026 09:00');
  }
  if (type === 'HEARING') {
    fireEvent.click(screen.getByRole('button', { name: 'Abrir calendário' }));
    const calendar = within(await screen.findByRole('dialog', { name: 'Escolher data e horário' }));
    fireEvent.click(calendar.getByRole('button', { name: '2 de dezembro de 2026' }));
    fireEvent.change(calendar.getByLabelText('Hora de início'), { target: { value: '09:15' } });
    expect(calendar.queryByLabelText('Hora de término')).toBeNull();
    fireEvent.click(calendar.getByRole('button', { name: 'Aplicar' }));
  }
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      '/activities',
      expect.objectContaining({ type, titleItemId: 'title-item', title: 'Título cadastrado' }),
    ),
  );
  if (type === 'EVENT') {
    expect(api.post).toHaveBeenCalledWith(
      '/activities',
      expect.objectContaining({
        startAt: combineDateTime('2026-12-01', '09:00'),
        endAt: combineDateTime('2026-12-01', '09:30'),
      }),
    );
  }
  if (type === 'HEARING') {
    expect(api.post).toHaveBeenCalledWith(
      '/activities',
      expect.objectContaining({
        startAt: combineDateTime('2026-12-02', '09:15'),
        endAt: null,
      }),
    );
  }
  expect(closed).toHaveBeenCalled();
});

it('cadastra o título pelo botão ao lado e só salva a atividade com o item confirmado', async () => {
  const entries = [{ id: 'title-item', type: 'TASK', name: 'Título cadastrado' }];
  const get = vi.mocked(api.get).getMockImplementation()!;
  vi.mocked(api.get).mockImplementation(async (url, ...rest) =>
    url === '/activity-title-items/TASK' ? ([...entries] as never) : get(url, ...rest),
  );
  let finish!: () => void;
  vi.mocked(api.post).mockImplementation((url) =>
    url === '/activity-title-items/TASK'
      ? new Promise((resolve) => {
          finish = () => {
            const item = { id: 'new-title', type: 'TASK', name: 'Conferir documentação' };
            entries.push(item);
            resolve(item as never);
          };
        })
      : (Promise.resolve({ id: 'created' }) as never),
  );
  const closed = open('TASK');
  const input = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Título da tarefa' });
  await waitFor(() => expect(input.disabled).toBe(false));
  await choose(input, 'Título cadastrado');
  // O cadastro pelo "+" não substitui o valor selecionado enquanto a API não confirma.
  fireEvent.click(screen.getByRole('button', { name: 'Cadastrar novo' }));
  const dialog = await screen.findByRole('dialog', { name: 'Cadastrar item — Tarefa' });
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Título' }), {
    target: { value: 'Conferir documentação' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith('/activity-title-items/TASK', {
      name: 'Conferir documentação',
      defaultDescription: null,
    }),
  );
  expect(input.value).toBe('title-item');
  // Enquanto o cadastro não termina, o formulário da atividade fica atrás do modal: o único "Salvar" alcançável é o dele.
  expect(screen.getAllByRole('button', { name: 'Salvar' })).toEqual([
    within(dialog).getByRole('button', { name: 'Salvar' }),
  ]);
  expect(api.post).not.toHaveBeenCalledWith('/activities', expect.anything());
  finish();
  await waitFor(() => expect(input.selectedOptions[0].label).toBe('Conferir documentação'));
  expect(input.value).toBe('new-title');
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Cadastrar item — Tarefa' })).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      '/activities',
      expect.objectContaining({ titleItemId: 'new-title', title: 'Conferir documentação' }),
    ),
  );
  expect(closed).toHaveBeenCalled();
});

it.each([
  ['TASK', 'Título da tarefa'],
  ['EVENT', 'Título do evento'],
  ['DEADLINE', 'Título do prazo'],
  ['HEARING', 'Título da audiência'],
] as const)(
  'preenche a observação padrão em %s e preserva o texto editado ao mudar o título',
  async (type, label) => {
    const original = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation(async (url, ...rest) =>
      url.startsWith('/activity-title-items/')
        ? ([
            {
              id: 'one',
              type,
              name: 'Primeiro',
              defaultDescription: 'Conferir documentos\nAvisar o cliente',
            },
            { id: 'two', type, name: 'Segundo', defaultDescription: 'Preparar audiência' },
          ] as never)
        : original(url, ...rest),
    );
    open(type);
    const select = screen.getByRole('combobox', { name: label });
    await waitFor(() => expect((select as HTMLSelectElement).disabled).toBe(false));
    await choose(select, 'Primeiro');
    const notes = screen.getByRole('textbox', { name: 'Observações' }) as HTMLTextAreaElement;
    expect(notes.value).toBe('Conferir documentos\nAvisar o cliente');
    await choose(select, 'Segundo');
    expect(notes.value).toBe('Preparar audiência');
    fireEvent.change(notes, { target: { value: 'Minha orientação' } });
    await choose(select, 'Primeiro');
    expect(notes.value).toBe('Minha orientação');
  },
);

it('valida título e data juntos quando falta selecionar um item', async () => {
  open('DEADLINE');
  fireEvent.change(screen.getByRole('textbox', { name: 'Data limite' }), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'Título do prazo' }).getAttribute('aria-invalid')).toBe(
      'true',
    ),
  );
  expect(screen.getByRole('textbox', { name: 'Data limite' }).getAttribute('aria-invalid')).toBe('true');
  expect(api.post).not.toHaveBeenCalled();
});

it('atividade proposta pelo Assistente abre com o título da tabela já escolhido e salva com o item', async () => {
  const original = vi.mocked(api.get).getMockImplementation()!;
  vi.mocked(api.get).mockImplementation(async (url, ...rest) =>
    url === '/activity-title-items/DEADLINE'
      ? ([
          {
            id: 'contestacao',
            type: 'DEADLINE',
            name: 'Contestação',
            defaultDescription: 'Conferir a procuração',
          },
          { id: 'replica', type: 'DEADLINE', name: 'Réplica' },
        ] as never)
      : original(url, ...rest),
  );
  open('DEADLINE', {
    date: '2026-12-15',
    title: 'Contestação',
    titleItemId: 'contestacao',
    description: 'Contestação da ação de cobrança.',
  });
  const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Título do prazo' });
  await waitFor(() => expect(select.value).toBe('contestacao'));
  // Como quem escolhe na lista: a observação padrão do título vem antes do que o Assistente escreveu.
  expect((screen.getByRole('textbox', { name: 'Observações' }) as HTMLTextAreaElement).value).toBe(
    'Conferir a procuração\n\nContestação da ação de cobrança.',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      '/activities',
      expect.objectContaining({ type: 'DEADLINE', title: 'Contestação', titleItemId: 'contestacao' }),
    ),
  );
});

it('tarefa nova salva as observações com as quebras de linha', async () => {
  open('TASK');
  const title = await screen.findByRole('combobox', { name: 'Título da tarefa' });
  await waitFor(() => expect((title as HTMLInputElement).disabled).toBe(false));
  await choose(title, 'Título cadastrado');
  fireEvent.change(screen.getByRole('textbox', { name: 'Observações' }), {
    target: { value: 'Parcela 01\nTel. 9846-4222' },
  });
  const list = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Lista de tarefas' });
  await waitFor(() => expect(list.selectedOptions[0]?.label).toBe('Minha lista'));
  expect(list.value).toBe('list');
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      '/activities',
      expect.objectContaining({ type: 'TASK', description: 'Parcela 01\nTel. 9846-4222' }),
    ),
  );
});

it('editar tarefa carrega e grava as observações', async () => {
  const existing = {
    id: 'task-1',
    type: 'TASK',
    version: 7,
    title: 'Tarefa existente',
    titleItemId: null,
    description: 'Antes',
    status: 'OPEN',
    priority: 0,
    dueDate: '2026-12-01',
    startAt: null,
    endAt: null,
    allDay: false,
    taskListId: 'list',
    responsibleId: 'owner',
    createdById: 'owner',
    participantIds: [],
    matter: null,
    consultation: null,
    location: null,
    modality: null,
    meetingUrl: null,
    alertAmount: null,
    alertUnit: null,
    externalEmails: [],
    recurrenceRule: null,
    recurrenceUntil: null,
    recurrenceParentId: null,
  };
  const get = vi.mocked(api.get).getMockImplementation()!;
  vi.mocked(api.get).mockImplementation(async (url, ...rest) =>
    url === '/activities/task-1' ? (existing as never) : get(url, ...rest),
  );
  const put = vi.spyOn(api, 'put').mockResolvedValue({ ...existing, description: 'Depois\nsegunda linha' });
  open('TASK', { editId: 'task-1' });
  const field = await screen.findByRole('textbox', { name: 'Observações' });
  expect((field as HTMLTextAreaElement).value).toBe('Antes');
  fireEvent.change(field, { target: { value: 'Depois\nsegunda linha' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/activities/task-1?scope=this',
      expect.objectContaining({ description: 'Depois\nsegunda linha' }),
      { 'If-Match': '7' },
    ),
  );
});

it('editar tarefa de uma equipe mantém a equipe como responsável', async () => {
  const existing = {
    id: 'task-2',
    type: 'TASK',
    version: 3,
    title: 'Tarefa da equipe',
    titleItemId: null,
    description: null,
    status: 'OPEN',
    priority: 0,
    dueDate: '2026-12-01',
    startAt: null,
    endAt: null,
    allDay: false,
    taskListId: 'list',
    responsibleId: null,
    responsibleTeamId: 'team-1',
    responsibleTeam: { id: 'team-1', name: 'Contencioso' },
    createdById: 'owner',
    participantIds: [],
    matter: null,
    consultation: null,
    location: null,
    modality: null,
    meetingUrl: null,
    alertAmount: null,
    alertUnit: null,
    externalEmails: [],
    recurrenceRule: null,
    recurrenceUntil: null,
    recurrenceParentId: null,
  };
  const get = vi.mocked(api.get).getMockImplementation()!;
  vi.mocked(api.get).mockImplementation(async (url, ...rest) =>
    url === '/activities/task-2' ? (existing as never) : get(url, ...rest),
  );
  const put = vi.spyOn(api, 'put').mockResolvedValue(existing);
  open('TASK', { editId: 'task-2' });
  expect(await screen.findByDisplayValue('Contencioso')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/activities/task-2?scope=this',
      expect.objectContaining({ responsibleId: null, responsibleTeamId: 'team-1' }),
      { 'If-Match': '3' },
    ),
  );
});

it('preenche data, hora, modalidade e link detectados no andamento antes de salvar a audiência', async () => {
  const hearingSuggestion = {
    ...detectCourtHearing(
      'Audiência de conciliação agendada para 18/12/2026 às 14h30. Modalidade virtual. Link: https://meet.example/sala',
    )!,
    excerpt: 'Audiência de conciliação agendada',
  };
  open('HEARING', { matterId: 'matter', matterLabel: 'Processo', movementId: 'movement', hearingSuggestion });
  const select = screen.getByRole('combobox', { name: 'Título da audiência' });
  await waitFor(() => expect((select as HTMLSelectElement).disabled).toBe(false));
  await choose(select, 'Título cadastrado');
  expect((screen.getByRole('textbox', { name: 'Data e hora da audiência' }) as HTMLInputElement).value).toBe(
    '18/12/2026 14:30',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      '/activities',
      expect.objectContaining({
        type: 'HEARING',
        matterId: 'matter',
        sourceMovementId: 'movement',
        startAt: '2026-12-18T17:30:00.000Z',
        modality: 'VIRTUAL',
        meetingUrl: 'https://meet.example/sala',
        description: 'Andamento do tribunal:\nAudiência de conciliação agendada',
      }),
    ),
  );
});

it('mantém o horário ausente em branco e exige preenchimento em vez de inventar meia-noite', async () => {
  const hearingSuggestion = detectCourtHearing('Audiência agendada para 18/12/2026.')!;
  open('HEARING', { matterId: 'matter', matterLabel: 'Processo', movementId: 'movement', hearingSuggestion });
  const select = screen.getByRole('combobox', { name: 'Título da audiência' });
  await waitFor(() => expect((select as HTMLSelectElement).disabled).toBe(false));
  await choose(select, 'Título cadastrado');
  expect((screen.getByRole('textbox', { name: 'Data e hora da audiência' }) as HTMLInputElement).value).toBe(
    '18/12/2026',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await screen.findByText('Informe o horário da audiência.');
  expect(api.post).not.toHaveBeenCalled();
});

it('edita os anexos imediatamente sem salvar ou perder as observações da atividade', async () => {
  const oldFile = {
    id: 'old-file',
    fileName: 'anterior.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 3,
    createdAt: '2026-11-03T12:00:00Z',
  };
  const newFile = { ...oldFile, id: 'new-file', fileName: 'novo.pdf' };
  const existing = {
    id: 'task-files',
    type: 'TASK',
    version: 7,
    title: 'Tarefa com documentos',
    titleItemId: null,
    description: 'Antes',
    status: 'OPEN',
    priority: 0,
    dueDate: '2026-12-01',
    startAt: null,
    endAt: null,
    allDay: false,
    taskListId: 'list',
    responsibleId: 'owner',
    createdById: 'owner',
    participantIds: [],
    matter: null,
    consultation: null,
    location: null,
    modality: null,
    meetingUrl: null,
    alertAmount: null,
    alertUnit: null,
    externalEmails: [],
    recurrenceRule: null,
    recurrenceUntil: null,
    recurrenceParentId: null,
    attachments: [oldFile],
    permissions: { canEdit: true },
  };
  const get = vi.mocked(api.get).getMockImplementation()!;
  vi.mocked(api.get).mockImplementation(async (url, ...rest) =>
    url === '/activities/task-files' ? (existing as never) : get(url, ...rest),
  );
  const put = vi.spyOn(api, 'put').mockResolvedValue(existing);
  const upload = vi.spyOn(api, 'upload').mockImplementation(async () => {
    existing.attachments = [oldFile, newFile];
    return existing.attachments as never;
  });
  open('TASK', { editId: 'task-files' });
  const field = await screen.findByRole('textbox', { name: 'Observações' });
  fireEvent.change(field, { target: { value: 'Observações ainda não salvas' } });
  // Desde 29/11/2026 a escolha é o texto "Adicionar anexo" (o FileDrop em texto), que também aceita soltar arquivos.
  const zone = await screen.findByRole('button', { name: 'Adicionar anexo' });
  fireEvent.drop(zone, {
    dataTransfer: { files: [new File(['pdf'], 'novo.pdf', { type: 'application/pdf' })] },
  });
  await screen.findByRole('button', { name: 'novo.pdf' });
  expect(upload).toHaveBeenCalledWith('/activities/task-files/attachments', expect.any(FormData));
  expect(put).not.toHaveBeenCalled();
  expect((field as HTMLTextAreaElement).value).toBe('Observações ainda não salvas');
  expect(screen.getByRole('button', { name: 'Excluir anterior.pdf' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/activities/task-files?scope=this',
      expect.objectContaining({ description: 'Observações ainda não salvas' }),
      { 'If-Match': '7' },
    ),
  );
});
