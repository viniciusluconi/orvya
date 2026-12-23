import { router, Stack } from 'expo-router';
import { ActionSheetIOS, Alert, Linking, Share } from 'react-native';
import { openFile, pickDocuments } from '@/lib/files';
import { ActivityDetailContent } from '@/features/atividades/ActivityDetailContent';
import { ActivityScreen } from '@/features/atividades/ActivityScreen';
import type { ActivityDetail } from '@/features/atividades/types';
import { activity, detail, event, freezeToday, LOOKUPS, MATTER, record } from '../dados/atividades';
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
  openFile: jest.fn(async () => undefined),
  clearOpenedFiles: jest.fn(),
  appendFile: (form: FormData, field: string, file: { name: string }) => form.append(field, file.name),
}));

const open = async (
  source: ActivityDetail | Refusal = detail(),
  answers: Record<string, unknown> = {},
  { me }: { me?: ReturnType<typeof person> } = {},
) => {
  await openScreen(
    '/agenda',
    { _layout: Stack, 'atividades/[id]': ActivityScreen },
    { ...LOOKUPS, 'GET /activities/a1': source, ...answers },
    { others: ['agenda', 'atividades/[id]/editar', 'processos/[id]/index', 'atendimentos/[id]/index'], me },
  );
  await testRouter.push('/atividades/a1');
};
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const press = async (name: string | RegExp) => fireEvent.press(await button(name));
const sent = (route: string) => server.sent(route).at(-1) as ServerRequest;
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
    buttons?.find((option) => option.text === label)?.onPress?.();
  });
  return asked;
}

beforeEach(() => {
  freezeToday();
  jest.mocked(pickDocuments).mockReset();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('mostra os dados na ordem do web e leva ao processo', async () => {
  await open(
    detail(activity({ participantIds: ['u-carla', 'u-juliana'], overdue: true, dueDate: '2026-12-10' })),
  );
  expect(await screen.findByRole('header', { name: 'Contestação' })).toBeTruthy();
  await screen.findByLabelText('Envolvidos: Carla Mendes, Juliana Prado');
  const labels = screen.getAllByLabelText(/^[A-Z][^:,]+: /).map((node) => node.props.accessibilityLabel);
  expect(labels).toEqual([
    'Processo: 1000001-47.2026.8.26.0100',
    'Juízo: 2ª Vara Cível de Vila Nova',
    'Partes: Marina Prates x Banco Lagoa Clara',
    'Data: 10/12/2026',
    'Criado por: Rafael Costa',
    'Responsável: Rafael Costa',
    'Status: Atrasada',
    'Prioridade: Sem prioridade',
    'Envolvidos: Carla Mendes, Juliana Prado',
    'Aviso: 2 dias antes',
  ]);
  await fireEvent.press(screen.getByRole('link', { name: 'Processo: 1000001-47.2026.8.26.0100' }));
  expect(screen).toHavePathname('/processos/m1');
  expect(server.missing).toEqual([]);
});

test('abre a sala virtual pelo sistema e mostra local e repetição', async () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await open(
    detail(
      event({
        id: 'a1',
        modality: 'VIRTUAL',
        meetingUrl: 'https://meet.exemplo.com.br/sala',
        recurrenceRule: 'WEEKLY',
        recurrenceUntil: '2027-01-31',
      }),
    ),
  );
  expect(await screen.findByText(/^Toda semana até 31\/01\/2027\./)).toBeTruthy();
  expect(screen.getByLabelText('Local: Virtual')).toBeTruthy();
  expect(screen.getByLabelText('Data: 22/12/2026 14:30 – 15:30')).toBeTruthy();
  await fireEvent.press(screen.getByRole('link', { name: 'Sala virtual: Acessar sala virtual' }));
  expect(openURL).toHaveBeenCalledWith('https://meet.exemplo.com.br/sala');
});

test('atividade excluída ou sem acesso', async () => {
  await open(new Refusal(404, 'NOT_FOUND', 'Atividade não encontrada.'));
  expect(await screen.findByText('Atividade não encontrada')).toBeTruthy();
  expect(screen.getByText('Ela pode ter sido excluída ou você não tem acesso a ela.')).toBeTruthy();
});

test('excluída por outra pessoa com a tela aberta, não continua oferecendo ações', async () => {
  await open(detail(), {
    'PATCH /activities/a1/quick': new Refusal(404, 'NOT_FOUND', 'Atividade não encontrada.'),
  });
  await press('Prioridade: Sem prioridade');
  server.on({ 'GET /activities/a1': new Refusal(404, 'NOT_FOUND', 'Atividade não encontrada.') });
  await press('Alta');
  expect(await screen.findByText('Ela pode ter sido excluída ou você não tem acesso a ela.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Concluir' })).toBeNull();
});

test('sem conexão explica e tenta de novo', async () => {
  let offline = true;
  await open(detail(), {
    'GET /activities/a1': () => {
      if (offline) throw new TypeError('Network request failed');
      return detail();
    },
  });
  expect(await screen.findByText('Você está sem conexão', {}, { timeout: 12_000 })).toBeTruthy();
  offline = false;
  await press('Tentar novamente');
  expect(await screen.findByText('Contestação')).toBeTruthy();
}, 15_000);

test('muda a prioridade na hora', async () => {
  await open(detail(), {
    'PATCH /activities/a1/quick': detail(activity({ priority: 3, version: 4 })),
  });
  await press('Prioridade: Sem prioridade');
  server.on({ 'GET /activities/a1': detail(activity({ priority: 3, version: 4 })) });
  await press('Alta');
  expect(await screen.findByLabelText('Prioridade: Alta')).toBeTruthy();
  expect(sent('PATCH /activities/a1/quick').body).toEqual({ priority: 3 });
});

test('muda o aviso com a versão que está na tela', async () => {
  await open(detail(), { 'PUT /activities/a1': detail(activity({ alertAmount: 5, version: 4 })) });
  await press('Aviso: 2 dias antes');
  await press('5 dias antes');
  await waitFor(() => expect(server.sent('PUT /activities/a1')).toHaveLength(1));
  const request = sent('PUT /activities/a1');
  expect(request.body).toEqual({ alertAmount: 5, alertUnit: 'DAYS' });
  expect(request.headers['If-Match']).toBe('3');
  expect(request.query.get('scope')).toBe('this');
});

test('avisa que a sala virtual apaga o endereço', async () => {
  const asked = alertAnswers('Mudar');
  await open(detail(event({ id: 'a1', modality: 'PRESENCIAL', location: 'Fórum, sala 512' })), {
    'PUT /activities/a1': detail(event({ id: 'a1', modality: 'VIRTUAL', version: 4 })),
  });
  await press('Local: Fórum, sala 512 · Presencial');
  await press('Virtual');
  await waitFor(() => expect(sent('PUT /activities/a1')?.body).toEqual({ modality: 'VIRTUAL' }));
  expect(asked).toEqual(['Mudar para Virtual? O endereço informado será apagado.']);
});

test('uma alteração feita por outra pessoa vira aviso, e a tela se atualiza', async () => {
  await open(detail(), {
    'PATCH /activities/a1/quick': new Refusal(409, 'VERSION_CONFLICT', 'Recarregue para ver.', {
      version: 9,
    }),
  });
  await press('Prioridade: Sem prioridade');
  server.on({ 'GET /activities/a1': detail(activity({ priority: 1, version: 9 })) });
  await press('Média');
  expect(
    await screen.findByText(
      'Esta atividade foi alterada por outra pessoa. Confira a versão atual e tente de novo.',
    ),
  ).toBeTruthy();
  expect(await screen.findByLabelText('Prioridade: Baixa')).toBeTruthy();
});

describe('observações', () => {
  const write = async (text: string) =>
    fireEvent.changeText(await screen.findByLabelText('Observações'), text);

  test('trocam "Concluir" por "Salvar" e vão com a versão', async () => {
    const saved = detail(
      activity({
        description: 'Juntar o contrato.',
        descriptionUpdatedById: 'u-carla',
        descriptionUpdatedAt: '2026-12-22T15:00:00.000Z',
        version: 4,
      }),
    );
    await open(detail(), { 'PUT /activities/a1': saved });
    await write('Juntar o contrato. ');
    expect(screen.queryByRole('button', { name: 'Concluir' })).toBeNull();
    server.on({ 'GET /activities/a1': saved });
    await press('Salvar');
    expect(await button('Concluir')).toBeTruthy();
    expect(sent('PUT /activities/a1').body).toEqual({ description: 'Juntar o contrato.' });
    expect(sent('PUT /activities/a1').headers['If-Match']).toBe('3');
    expect(await screen.findByText('(Carla Mendes às 22/12/2026 12:00)')).toBeTruthy();
  });

  test('perguntam antes de sair sem salvar', async () => {
    const asked = alertAnswers('Descartar alterações');
    await open();
    await write('Rascunho');
    await act(async () => router.back());
    await waitFor(() => expect(screen).toHavePathname('/agenda'));
    expect(asked).toEqual([
      'Descartar alterações? Há alterações não salvas. Descartá-las encerra esta edição.',
    ]);
  });

  test('são salvas antes de a atividade passar a outra pessoa', async () => {
    const saved = detail(activity({ description: 'Juntar a procuração.', version: 4 }));
    // Quem não criou o prazo deixa de editá-lo ao passá-lo adiante.
    const delegated = detail(
      activity({ description: 'Juntar a procuração.', responsibleId: 'u-juliana', version: 5 }),
      { permissions: { canEdit: false, canDelete: false, canComplete: false } },
    );
    await open(detail(), { 'PUT /activities/a1': saved, 'PATCH /activities/a1/quick': delegated });
    await write('Juntar a procuração.');
    server.on({ 'GET /activities/a1': saved });
    await press('Responsável: Rafael Costa');
    await waitFor(() =>
      expect(sent('PUT /activities/a1')?.body).toEqual({ description: 'Juntar a procuração.' }),
    );
    server.on({ 'GET /activities/a1': delegated });
    await press('Juliana Prado');
    await waitFor(() =>
      expect(sent('PATCH /activities/a1/quick')?.body).toEqual({ responsibleId: 'u-juliana' }),
    );
    expect(await screen.findByLabelText('Responsável: Juliana Prado')).toBeTruthy();
    expect(screen.getByText('Juntar a procuração.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull();
  });

  test('não passam por cima do que outra pessoa escreveu', async () => {
    const asked = alertAnswers('Ver versão atual');
    await open(detail(), {
      'PUT /activities/a1': new Refusal(409, 'VERSION_CONFLICT', 'Recarregue.', { version: 5 }),
    });
    await write('Meu texto');
    server.on({ 'GET /activities/a1': detail(activity({ description: 'Texto da Juliana', version: 5 })) });
    await press('Salvar');
    expect(await screen.findByDisplayValue('Texto da Juliana')).toBeTruthy();
    expect(asked).toEqual([
      'Esta atividade foi alterada por outra pessoa. O que você escreveu ainda não foi salvo.',
    ]);
  });
});

test('se outra pessoa concluiu antes, a tela fica na atividade, para o texto não se perder', async () => {
  const closed = detail(activity({ status: 'DONE', completionResult: 'Feito pela Juliana.', version: 5 }));
  await open(detail(), { 'POST /activities/a1/complete': closed });
  await press('Concluir');
  await fireEvent.changeText(await screen.findByLabelText('Resultado'), 'Protocolo 77.');
  server.on({ 'GET /activities/a1': closed });
  await fireEvent.press((await screen.findAllByRole('button', { name: 'Concluir' })).at(-1)!);
  await screen.findByText('Esta atividade já tinha sido concluída');
  await fireEvent.press((await screen.findAllByRole('button', { name: 'Fechar' })).at(-1)!);
  expect(await screen.findByText('Feito pela Juliana.')).toBeTruthy();
  expect(await button('Reabrir')).toBeTruthy();
  expect(screen).toHavePathname('/atividades/a1');
  expect(screen.queryByText('Atividade concluída.')).toBeNull();
});

test('concluir fecha a tela; reabrir e reagendar mantêm', async () => {
  await open(detail(), { 'POST /activities/a1/complete': detail(activity({ status: 'DONE', version: 4 })) });
  await press('Concluir');
  await fireEvent.press((await screen.findAllByRole('button', { name: 'Concluir' })).at(-1)!);
  await waitFor(() => expect(screen).toHavePathname('/agenda'), { timeout: 3000 });
  expect(sent('POST /activities/a1/complete').body).toEqual({});
});

test('reagenda a audiência com a hora', async () => {
  const hearing = event({ id: 'a1', type: 'HEARING', matter: MATTER, matterId: 'm1' });
  await open(detail(hearing), { 'PATCH /activities/a1/quick': detail({ ...hearing, version: 4 }) });
  await press('Reagendar');
  await press('Próxima segunda');
  await fireEvent.press((await screen.findAllByRole('button', { name: 'Reagendar' })).at(-1)!);
  await waitFor(() =>
    expect(sent('PATCH /activities/a1/quick')?.body).toEqual({ startAt: '2026-12-28T17:30:00.000Z' }),
  );
  expect(screen).toHavePathname('/atividades/a1');
});

test('tira a data de uma tarefa', async () => {
  const task = activity({ type: 'TASK', alertAmount: null, alertUnit: null });
  await open(detail(task), { 'POST /activities/a1/reschedule': detail({ ...task, dueDate: null }) });
  await press('Data: 22/12/2026');
  await press('Remover a data');
  await waitFor(() => expect(sent('POST /activities/a1/reschedule')?.body).toEqual({ preset: 'NONE' }));
});

test('compartilha o lembrete pela folha do iPhone', async () => {
  const share = jest
    .spyOn(Share, 'share')
    .mockResolvedValue({ action: 'sharedAction', activityType: undefined });
  await open();
  await press('Compartilhar lembrete');
  expect(share.mock.calls[0][0]).toMatchObject({
    message: expect.stringContaining(
      'Prazo: Contestação\nData: 22/12/2026\nProcesso: 1000001-47.2026.8.26.0100',
    ),
  });
});

test('o menu edita, cancela e exclui conforme a permissão', async () => {
  const shown = menuAnswers('Editar');
  await open(detail(activity(), { permissions: { canEdit: true, canDelete: false, canComplete: false } }));
  await press('Mais ações');
  expect(shown).toEqual([['Editar', 'Cancelar']]);
  expect(screen).toHavePathname('/atividades/a1/editar');
});

test('quem só consulta vê os dados, sem nenhuma ação', async () => {
  await open(
    detail(activity({ description: 'Prazo em dobro.' }), {
      permissions: { canEdit: false, canDelete: false, canComplete: false },
    }),
  );
  expect(await screen.findByText('Prazo em dobro.')).toBeTruthy();
  for (const name of ['Concluir', 'Reagendar', 'Mais ações', 'Adicionar anexo', /^Data:/, /^Prioridade:/])
    expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.queryByText('Anexos')).toBeNull();
  // O lembrete é só texto: qualquer pessoa compartilha.
  expect(await button('Compartilhar lembrete')).toBeTruthy();
});

test('em escritório só para consulta, a permissão do servidor não libera as ações', async () => {
  await open(detail(), {}, { me: person({ tenant: { readOnly: true } }) });
  expect(await screen.findByLabelText('Data: 22/12/2026')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Concluir' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Mais ações' })).toBeNull();
});

test('mostra o resultado e reabre a encerrada', async () => {
  alertAnswers('Reabrir');
  const done = activity({
    status: 'DONE',
    completionResult: 'Protocolada sob o número 77.',
    completedById: 'u-rafael',
    completedAt: '2026-12-21T18:00:00.000Z',
  });
  await open(detail(done), { 'POST /activities/a1/reopen': detail(activity({ version: 5 })) });
  expect(await screen.findByText('Protocolada sob o número 77.')).toBeTruthy();
  expect(await screen.findByText('(Rafael Costa às 21/12/2026 15:00)')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Reagendar' })).toBeNull();
  server.on({ 'GET /activities/a1': detail(activity({ version: 5 })) });
  await press('Reabrir');
  expect(await button('Concluir')).toBeTruthy();
  expect(screen).toHavePathname('/atividades/a1');
});

describe('anexos', () => {
  const file = {
    id: 'f1',
    fileName: 'procuração.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 204_800,
    createdAt: '',
  };
  const linked = {
    id: 'd1',
    description: 'Contrato social',
    kind: 'FILE' as const,
    fileName: 'contrato.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 1024,
    url: null,
  };

  test('envia na hora e mostra o que o servidor guardou', async () => {
    menuAnswers('Arquivos');
    jest
      .mocked(pickDocuments)
      .mockResolvedValue([
        { uri: 'file:///p.pdf', name: 'procuração.pdf', mime: 'application/pdf', size: 204_800 },
      ]);
    await open(detail(), { 'POST /activities/a1/attachments': [file] });
    await screen.findByText('Contestação');
    server.on({ 'GET /activities/a1': detail(activity(), { attachments: [file] }) });
    await press('Adicionar anexo');
    expect(await screen.findByText('Arquivo anexado.')).toBeTruthy();
    expect(await button('procuração.pdf, 200 KB')).toBeTruthy();
    expect((sent('POST /activities/a1/attachments').body as FormData).get('files')).toBe('procuração.pdf');
  });

  test('abre no visualizador e exclui com confirmação', async () => {
    const asked = alertAnswers('Excluir mesmo assim');
    await open(detail(activity(), { attachments: [file] }), { 'DELETE /activities/a1/attachments/f1': [] });
    await press('procuração.pdf, 200 KB');
    expect(openFile).toHaveBeenCalledWith({
      path: '/activities/a1/attachments/f1',
      name: 'procuração.pdf',
      title: 'procuração.pdf',
    });
    server.on({ 'GET /activities/a1': detail() });
    await press('Excluir procuração.pdf');
    expect(await screen.findByText('Anexo excluído.')).toBeTruthy();
    expect(asked).toEqual(['Excluir anexo? O arquivo "procuração.pdf" será excluído da atividade.']);
    await waitFor(() => expect(screen.queryByText('procuração.pdf')).toBeNull());
  });

  test('tira o documento do escritório sem excluí-lo', async () => {
    const asked = alertAnswers('Remover');
    await open(detail(activity(), { documents: [linked] }), { 'DELETE /activities/a1/documents/d1': [] });
    expect(await screen.findByText('Documento do Orvya · contrato.pdf')).toBeTruthy();
    server.on({ 'GET /activities/a1': detail() });
    await press('Remover Contrato social da atividade');
    expect(await screen.findByText('Documento removido da atividade.')).toBeTruthy();
    expect(asked).toEqual([
      'Remover documento? "Contrato social" sai desta atividade e continua em Documentos.',
    ]);
  });
});

test('o registro mostra o texto formatado, quem inseriu e o que veio anexado', async () => {
  const file = { id: 'f1', fileName: 'ata.pdf', mimeType: 'application/pdf', sizeBytes: 1024, createdAt: '' };
  await open(detail(record({ id: 'a1' }), { attachments: [file] }));
  expect(await screen.findByLabelText('Data: 21/12/2026 15:20')).toBeTruthy();
  expect(screen.getByLabelText('Registrado em: 01/12/2026 às 09:00')).toBeTruthy();
  expect(screen.getByText('confirmou')).toBeTruthy();
  expect(screen.getByText('ata.pdf')).toBeTruthy();
  expect(screen.queryByLabelText('Observações')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Compartilhar lembrete' })).toBeNull();
  await press('Editar');
  expect(screen).toHavePathname('/atividades/a1/editar');
});

test('na fila de prazos, avisa quem a usa para passar à próxima', async () => {
  const onAdvance = jest.fn();
  await openScreen(
    '/fila',
    { fila: () => <ActivityDetailContent id="a1" header={false} onAdvance={onAdvance} /> },
    {
      ...LOOKUPS,
      'GET /activities/a1': detail(),
      'POST /activities/a1/reschedule': detail(activity({ version: 4 })),
    },
  );
  await press('Reagendar');
  await press('Amanhã');
  await fireEvent.press((await screen.findAllByRole('button', { name: 'Reagendar' })).at(-1)!);
  await waitFor(() => expect(onAdvance).toHaveBeenCalledWith('reschedule'));
});

test('na fila de prazos, a excluída continua à vista só enquanto a fila passa à próxima', async () => {
  menuAnswers('Excluir');
  alertAnswers('Excluir mesmo assim');
  const onAdvance = jest.fn();
  await openScreen(
    '/fila',
    { _layout: Stack, fila: () => <ActivityDetailContent id="a1" onAdvance={onAdvance} /> },
    { ...LOOKUPS, 'GET /activities/a1': detail(), 'DELETE /activities/a1': { deleted: 1 } },
  );
  await screen.findByText('Contestação');
  server.on({ 'GET /activities/a1': new Refusal(404, 'NOT_FOUND', 'Atividade não encontrada.') });
  await press('Mais ações');
  await waitFor(() => expect(onAdvance).toHaveBeenCalledWith('delete'));
  await waitFor(() => expect(server.sent('GET /activities/a1')).toHaveLength(2));
  expect(screen.getByText('Contestação')).toBeTruthy();
  expect(await screen.findByText('Atividade não encontrada', {}, { timeout: 3000 })).toBeTruthy();
});
