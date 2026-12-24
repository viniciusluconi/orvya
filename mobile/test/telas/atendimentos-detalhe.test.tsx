import { Stack } from 'expo-router';
import { consultation, NOTES } from '../dados/atendimentos';
import { answerAlert } from '../dados/processos';
import { chooseFromMenus } from '../menu';
import {
  fireEvent,
  openScreen,
  person,
  Refusal,
  screen,
  server,
  waitFor,
  type ServerRequest,
} from '../telas';
import { ConsultationScreen } from '@/features/atendimentos/ConsultationScreen';
import type { ConsultationDetail } from '@/features/atendimentos/types';

const open = (
  detail: ConsultationDetail | Refusal = consultation(),
  answers: Record<string, unknown> = {},
  { url = '/atendimentos/a1', ...options }: { url?: string; me?: ReturnType<typeof person> } = {},
) =>
  openScreen(
    url,
    // As ações do atendimento ficam na barra de navegação da pilha.
    { _layout: Stack, 'atendimentos/[id]/index': ConsultationScreen },
    {
      'GET /consultations/a1': detail,
      'GET /follows': { following: false, followers: 0 },
      'GET /comments': [],
      'GET /tags': [],
      ...answers,
    },
    {
      others: [
        'agenda',
        'atendimentos/index',
        'atendimentos/[id]/editar',
        'atendimentos/[id]/registros/novo',
        'atendimentos/[id]/registros/[registro]',
        'processos/novo',
        'processos/[id]/index',
        'contatos/[id]/index',
        'atividades/nova',
        'historico',
      ],
      ...options,
    },
  );

/** Servidor que guarda o atendimento: a gravação muda o que as próximas leituras devolvem. */
function saving(initial: ConsultationDetail, route: string, change: (body: unknown) => ConsultationDetail) {
  let current = initial;
  return {
    'GET /consultations/a1': () => current,
    [route]: ({ body }: ServerRequest) => (current = change(body)),
  };
}

/** Título e texto da última pergunta feita. */
const asked = (alert: ReturnType<typeof answerAlert>) => alert.mock.calls.at(-1)!.slice(0, 2).join(' ');

/** O menu espera a situação de "Seguir", que chega depois do atendimento. */
async function openMenu({ follow = true } = {}) {
  if (follow) await screen.findByText('Seguir');
  await fireEvent.press(await screen.findByLabelText('Mais ações'));
}

afterEach(() => jest.restoreAllMocks());

test('mostra a identificação e os registros por dia, com data e hora do escritório', async () => {
  await open(
    consultation({
      clients: [
        { id: 'c1', name: 'Marina Prates' },
        { id: 'c2', name: 'Otávio Lemos' },
      ],
      matterId: 'm1',
      matter: { id: 'm1', title: 'Marina Prates x Banco Lagoa Clara', type: 'LAWSUIT' },
      waitingOn: 'OFFICE',
      waitingSince: '2026-12-15T12:00:00.000Z',
      tags: [{ id: 't1', name: 'Urgente', color: 'red' }],
    }),
  );
  expect(await screen.findByText('Clientes')).toBeTruthy();
  expect(screen.getByText('Ativo')).toBeTruthy();
  expect(screen.getByText('Rafael Costa')).toBeTruthy();
  expect(screen.getByLabelText('De quem é a vez: Aguardando o escritório')).toBeTruthy();
  expect(screen.getByText('Desde 15/12/2026')).toBeTruthy();
  expect(screen.getByText('Urgente')).toBeTruthy();
  expect(screen.getByText('16/12/2026')).toBeTruthy();
  expect(screen.getByText('18:13 · Por Carla Mendes')).toBeTruthy();
  expect(screen.getByText('Primeira conversa por telefone.')).toBeTruthy();
  await fireEvent.press(screen.getByText('Marina Prates x Banco Lagoa Clara'));
  expect(screen).toHavePathname('/processos/m1');
  expect(server.missing).toEqual([]);
});

test('marca de quem é a vez, com a situação atual marcada na lista', async () => {
  const initial = consultation({ waitingOn: 'OFFICE' });
  await open(
    initial,
    saving(initial, 'PUT /consultations/a1/waiting', (body) => consultation(body as object)),
  );
  const menus = chooseFromMenus('Aguardando o escritório', 'Aguardando o cliente');
  // Escolher a que já vale não grava nada.
  await fireEvent.press(await screen.findByLabelText(/^De quem é a vez/));
  expect(menus[0]).toMatchObject({
    options: ['Aguardando o cliente', 'Aguardando o escritório', 'Sem espera'],
    selected: 'Aguardando o escritório',
  });
  expect(server.sent('PUT /consultations/a1/waiting')).toHaveLength(0);
  await fireEvent.press(screen.getByLabelText(/^De quem é a vez/));
  expect(await screen.findByText('Marcado como “Aguardando o cliente”.')).toBeTruthy();
  expect(server.sent('PUT /consultations/a1/waiting')).toHaveLength(1);
  expect(server.sent('PUT /consultations/a1/waiting')[0].body).toEqual({ waitingOn: 'CLIENT' });
  expect(await screen.findByLabelText('De quem é a vez: Aguardando o cliente')).toBeTruthy();
});

test('uma recusa do servidor aparece no aviso, e o atendimento é conferido de novo', async () => {
  await open(consultation(), {
    'PUT /consultations/a1/waiting': new Refusal(
      422,
      'CONSULTATION_CLOSED',
      'Reabra o atendimento para marcar de quem é a vez.',
    ),
  });
  chooseFromMenus('Aguardando o cliente');
  await fireEvent.press(await screen.findByLabelText('De quem é a vez'));
  expect(await screen.findByText('Reabra o atendimento para marcar de quem é a vez.')).toBeTruthy();
  await waitFor(() => expect(server.sent('GET /consultations/a1').length).toBeGreaterThan(1));
});

test('encerra e, encerrado, oferece reabrir e esconde a vez', async () => {
  const closed = consultation({ status: 'CLOSED', closedAt: '2026-12-22T12:00:00.000Z' });
  await open(
    consultation(),
    saving(consultation(), 'POST /consultations/a1/close', () => closed),
  );
  const menus = chooseFromMenus('Encerrar');
  await openMenu();
  expect(await screen.findByText('O atendimento foi encerrado.')).toBeTruthy();
  expect(await screen.findByText('Encerrado')).toBeTruthy();
  expect(screen.getByText('em 22/12/2026')).toBeTruthy();
  expect(screen.queryByLabelText(/^De quem é a vez/)).toBeNull();
  expect(menus[0].options).toEqual([
    'Editar',
    'Seguir',
    'Etiquetas',
    'Histórico de alterações',
    'Encerrar',
    'Transformar em processo',
    'Excluir',
  ]);
  await openMenu();
  expect(menus[1].options).toContain('Reabrir');
});

test('exclui um registro depois de perguntar', async () => {
  await open(
    consultation(),
    saving(consultation(), 'DELETE /consultations/a1/notes/n2', () => consultation({ notes: [NOTES[1]] })),
  );
  const alert = answerAlert('Excluir');
  await fireEvent.press((await screen.findAllByLabelText('Excluir registro'))[0]);
  expect(await screen.findByText('Registro excluído.')).toBeTruthy();
  expect(asked(alert)).toBe('Excluir registro? Esta ação não poderá ser desfeita.');
  await waitFor(() => expect(screen.queryByText('Cliente trouxe os comprovantes de pagamento.')).toBeNull());
  // O último registro não pode sair.
  expect(screen.queryByLabelText('Excluir registro')).toBeNull();
});

test('cada um só altera o próprio registro, quando o servidor diz assim', async () => {
  await open(
    consultation({
      notes: [NOTES[0], { ...NOTES[1], permissions: { canEdit: false, canDelete: false } }],
    }),
  );
  await fireEvent.press(await screen.findByLabelText('Editar registro'));
  expect(screen).toHavePathname('/atendimentos/a1/registros/n2');
});

test('exclui o atendimento e volta', async () => {
  await open(consultation(), { 'DELETE /consultations/a1': undefined });
  chooseFromMenus('Excluir');
  const alert = answerAlert('Excluir');
  await openMenu();
  await waitFor(() => expect(screen).toHavePathname('/agenda'));
  expect(asked(alert)).toBe(
    'Excluir atendimento? O atendimento "Revisão de contrato de aluguel" e seus registros serão excluídos.',
  );
  expect(screen.queryByText('Atendimento não encontrado')).toBeNull();
});

test('transforma em processo: leva o atendimento para o cadastro', async () => {
  await open();
  chooseFromMenus('Transformar em processo');
  const alert = answerAlert('Revisar novo processo');
  await openMenu();
  await waitFor(() => expect(screen).toHavePathname('/processos/novo'));
  expect(screen).toHaveSearchParams({
    atendimento: 'a1',
    atendimentoNome: 'Revisão de contrato de aluguel',
  });
  expect(asked(alert)).toContain('Criar processo a partir do atendimento');
});

test('o que se adiciona já vem ligado ao atendimento, ao processo e ao primeiro cliente', async () => {
  await open(
    consultation({ matterId: 'm1', matter: { id: 'm1', title: 'Marina x Banco', type: 'LAWSUIT' } }),
  );
  const menus = chooseFromMenus('Tarefa');
  await fireEvent.press(await screen.findByLabelText('Adicionar ao atendimento'));
  expect(menus[0].options).toEqual(['Tarefa', 'Evento', 'Prazo', 'Documento', 'Honorário']);
  await waitFor(() => expect(screen).toHavePathname('/atividades/nova'));
  expect(screen).toHaveSearchParams({
    processo: 'm1',
    processoNome: 'Marina x Banco',
    atendimento: 'a1',
    atendimentoNome: 'Revisão de contrato de aluguel',
    contato: 'c1',
    contatoNome: 'Marina Prates',
    tipo: 'TASK',
  });
});

test('quem não pode editar ainda registra e marca a vez, mas não altera o atendimento', async () => {
  await open(
    consultation({ permissions: { canEdit: false, canDelete: false } }),
    {},
    {
      me: person({
        membership: {
          profile: 'COLLABORATOR',
          isAdmin: false,
          canAccessFinancial: false,
          canAccessHonoraries: false,
        } as never,
      }),
    },
  );
  const menus = chooseFromMenus();
  await openMenu();
  expect(menus[0].options).toEqual(['Seguir', 'Etiquetas', 'Histórico de alterações']);
  await fireEvent.press(screen.getByLabelText('Adicionar ao atendimento'));
  // Prazo e honorário dependem do perfil e do acesso.
  expect(menus[1].options).toEqual(['Tarefa', 'Evento', 'Documento']);
  expect(screen.getByLabelText('De quem é a vez')).toBeTruthy();
  await fireEvent.press(screen.getByText('Adicionar registro'));
  expect(screen).toHavePathname('/atendimentos/a1/registros/novo');
});

test('escritório só para consulta: lê tudo e não altera nada', async () => {
  await open(consultation({ waitingOn: 'CLIENT' }), {}, { me: person({ tenant: { readOnly: true } }) });
  expect(await screen.findByText('Primeira conversa por telefone.')).toBeTruthy();
  // Sem o botão, a vez aparece como selo.
  expect(screen.getByText('Aguardando o cliente')).toBeTruthy();
  for (const label of ['Adicionar ao atendimento', 'Editar registro', 'Excluir registro', 'Etiquetar'])
    expect(screen.queryByLabelText(label)).toBeNull();
  expect(screen.queryByText('Adicionar registro')).toBeNull();
  const menus = chooseFromMenus();
  await openMenu({ follow: false });
  expect(menus[0].options).toEqual(['Histórico de alterações']);
});

test('um aviso de comentário abre direto nos comentários', async () => {
  await open(consultation(), {}, { url: '/atendimentos/a1?secao=comentarios' });
  expect(await screen.findByText('Nenhum comentário')).toBeTruthy();
  expect(server.sent('GET /comments')[0].query.toString()).toBe('entity=CONSULTATION&id=a1');
  await fireEvent.press(screen.getByLabelText(/^Registros/));
  expect(await screen.findByText('Primeira conversa por telefone.')).toBeTruthy();
});

test('atendimento excluído ou sem acesso explica e leva à lista', async () => {
  await open(new Refusal(404, 'NOT_FOUND', 'Atendimento não encontrado.'));
  expect(await screen.findByText('Atendimento não encontrado')).toBeTruthy();
  await fireEvent.press(screen.getByText('Voltar para atendimentos'));
  expect(screen).toHavePathname('/atendimentos');
});
