import { Stack, useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';
import type { MovementHearingSuggestion } from '@orvya/shared';
import { useActivityDraft } from '@/features/atividades/openActivityForm';
import { HearingSuggestions } from '@/features/notificacoes/HearingSuggestions';
import { NotificationsScreen } from '@/features/notificacoes/NotificationsScreen';
import { hearingAlert, inbox, matter, suggestion } from '../dados/notificacoes';
import { chooseFromMenus, openedMenus } from '../menu';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';

type Answers = Parameters<typeof openScreen>[2];
type Options = Parameters<typeof openScreen>[3];
const HANDLED = 'POST /alerts/a-audiencia/hearing-suggestions/v-aud/handled';
const IN_ALERT = '/alerts/a-audiencia/hearing-suggestions/v-aud/feedback';
const IN_MATTER = '/matters/p-souza/hearing-suggestions/v-aud/feedback';
const hearing = (id: string, title: string, canApply = true) => ({
  id,
  title,
  startAt: '2027-01-10T17:00:00.000Z',
  canApply,
});

/** Formulário de atividade de mentira: mostra com o que abriu e "salva". */
function Form() {
  const params = useLocalSearchParams();
  const { saved } = useActivityDraft();
  return (
    <>
      <Text testID="formulario">{JSON.stringify(params)}</Text>
      <Text onPress={() => saved({ id: 'h-nova' } as never)}>Salvar</Text>
    </>
  );
}
const form = async () =>
  JSON.parse((await screen.findByTestId('formulario')).props.children as string) as Record<string, string>;

const routes = {
  _layout: Stack,
  notificacoes: NotificationsScreen,
  'atividades/nova': Form,
  'atividades/[id]/editar': Form,
};
/** Na lista de notificações, dentro do aviso do andamento. */
const openAlert = (items: MovementHearingSuggestion[], answers: Answers = {}, options?: Options) =>
  openScreen(
    '/notificacoes',
    routes,
    { ...inbox([hearingAlert(items)]).answers, [HANDLED]: undefined, ...answers },
    options,
  );
/** No processo. */
function openMatter(items: MovementHearingSuggestion[], movementId?: string, answers: Answers = {}) {
  const Matter = () => (
    <View testID="processo">
      <HearingSuggestions matterId={matter.id} matterTitle={matter.title} movementId={movementId} />
    </View>
  );
  return openScreen(
    '/processo',
    { ...routes, processo: Matter },
    { 'GET /matters/p-souza/hearing-suggestions': { items }, ...answers },
  );
}
const chip = (name: RegExp | string = /^Sugestão: /) => screen.findByRole('button', { name });
const review = async (name?: RegExp) => {
  await fireEvent.press(await chip(name));
  await screen.findByText('Sugestão de audiência');
};
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const gone = () => waitFor(() => expect(screen.queryByText('Sugestão de audiência')).toBeNull());

afterEach(() => {
  expect(server.missing).toEqual([]);
  jest.restoreAllMocks();
});

describe('no processo', () => {
  test('sem sugestões, não ocupa espaço', async () => {
    await openMatter([]);
    await waitFor(() => expect(server.sent('GET /matters/p-souza/hearing-suggestions')).toHaveLength(1));
    expect(screen.getByTestId('processo')).toBeEmptyElement();
  });

  test('uma falha ao buscar também não', async () => {
    await openMatter([], undefined, {
      'GET /matters/p-souza/hearing-suggestions': new Refusal(403, 'FORBIDDEN', 'Sem acesso.'),
    });
    await waitFor(() => expect(server.sent('GET /matters/p-souza/hearing-suggestions')).toHaveLength(1));
    expect(screen.getByTestId('processo')).toBeEmptyElement();
  });

  test('mostra todas num cartão, ou só as do andamento', async () => {
    const items = [
      suggestion(),
      suggestion({
        movementId: 'v-outro',
        action: 'CANCEL',
        event: 'CANCELED',
        date: null,
        time: null,
        modality: null,
      }),
    ];
    const { unmount } = await openMatter(items);
    expect(await screen.findByText('Sugestões de audiência')).toBeTruthy();
    expect(await chip('Sugestão: Criar audiência · 14/01/2027 · 14:00 · Virtual')).toBeTruthy();
    expect(await chip('Sugestão: Cancelar audiência')).toBeTruthy();
    await unmount();
    await openMatter(items, 'v-outro');
    expect(await chip('Sugestão: Cancelar audiência')).toBeTruthy();
    expect(screen.queryByText('Sugestões de audiência')).toBeNull();
    expect(screen.queryByText(/^Criar audiência/)).toBeNull();
  });

  test('a audiência criada a partir daqui já esconde a sugestão: só busca de novo', async () => {
    await openMatter([suggestion()]);
    await review();
    expect(screen.queryByRole('button', { name: 'Dispensar sugestão' })).toBeNull();
    await press('Criar audiência');
    expect(await form()).toMatchObject({ processo: 'p-souza', processoNome: matter.title });
    server.on({ 'GET /matters/p-souza/hearing-suggestions': { items: [] } });
    await fireEvent.press(screen.getByText('Salvar'));
    await waitFor(() => expect(server.sent('GET /matters/p-souza/hearing-suggestions')).toHaveLength(2));
    expect(server.requests.some(({ path }) => path.endsWith('/handled'))).toBe(false);
  });
});

describe('revisão', () => {
  test('mostra o que o tribunal informou e abre o formulário já preenchido', async () => {
    await openAlert([suggestion()]);
    await review();
    for (const text of [
      'Audiência agendada',
      'Audiência de conciliação',
      '14/01/2027',
      '14:00',
      'Virtual',
      'https://sala.exemplo.com.br/123',
      'Audiência de conciliação designada para 14/01/2027 às 14:00.',
    ])
      expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    expect(screen.queryByText('Confira a data no andamento antes de salvar.')).toBeNull();
    await press('Criar audiência');
    expect(await form()).toMatchObject({
      tipo: 'HEARING',
      processo: 'p-souza',
      titulo: 'Audiência de conciliação',
      data: '2027-01-14',
      hora: '14:00',
      modalidade: 'VIRTUAL',
      link: 'https://sala.exemplo.com.br/123',
      andamento: 'v-aud',
    });
    expect(server.sent(HANDLED)).toHaveLength(0);
    await fireEvent.press(screen.getByText('Salvar'));
    await waitFor(() => expect(server.sent(HANDLED)).toHaveLength(1));
  });

  test('com pouca certeza ou sem data, pede conferência', async () => {
    await openAlert([
      suggestion({
        confidence: 0.3,
        date: null,
        time: null,
        event: 'RESCHEDULED',
        modality: null,
        meetingUrl: null,
      }),
    ]);
    await review();
    expect(screen.getByText('Confira a data no andamento antes de salvar.')).toBeTruthy();
    expect(screen.getByText('Não identificada')).toBeTruthy();
    expect(screen.getByText('Não identificado')).toBeTruthy();
    expect(screen.queryByText('Modalidade')).toBeNull();
    expect(
      screen.getByText('Não há audiência ativa neste processo: a sugestão é criar uma nova.'),
    ).toBeTruthy();
  });

  test('redesignar muda a audiência do processo; com mais de uma, a pessoa escolhe', async () => {
    await openAlert([
      suggestion({
        event: 'RESCHEDULED',
        action: 'RESCHEDULE',
        activities: [
          hearing('h1', 'Conciliação'),
          hearing('h2', 'Instrução'),
          hearing('h3', 'De outra pessoa', false),
        ],
      }),
    ]);
    await review();
    expect(screen.getByRole('button', { name: 'Redesignar audiência' })).toBeDisabled();
    await fireEvent.press(screen.getByText('Selecione a audiência'));
    expect(screen.queryByText(/De outra pessoa/)).toBeNull();
    await fireEvent.press(await screen.findByText('10/01/2027, 14:00 · Instrução'));
    await press('Redesignar audiência');
    expect(await form()).toMatchObject({ id: 'h2', tipo: 'HEARING', data: '2027-01-14', andamento: 'v-aud' });
  });

  test('sem permissão ou num escritório só para consulta, mostra sem oferecer mudanças', async () => {
    const { unmount } = await openAlert([suggestion({ canApply: false })]);
    await review();
    expect(screen.getByText('Seu acesso permite consultar esta sugestão.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Criar audiência' })).toBeNull();
    await unmount();
    await openAlert([suggestion()], {}, { me: person({ tenant: { readOnly: true } }) });
    await review();
    expect(screen.getByText('Seu acesso permite consultar esta sugestão.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Criar audiência' })).toBeNull();
  });

  test('dispensar tira a sugestão da notificação sem criar nada', async () => {
    await openAlert([suggestion()]);
    await review();
    await press('Dispensar sugestão');
    expect(await screen.findByText('Sugestão dispensada.')).toBeTruthy();
    expect(server.sent(HANDLED)).toHaveLength(1);
    await gone();
  });
});

describe('cancelamento', () => {
  const canceled = suggestion({
    event: 'CANCELED',
    action: 'CANCEL',
    date: null,
    time: null,
    activities: [hearing('h1', 'Conciliação')],
  });

  test('cancela a única audiência do processo e resolve a sugestão', async () => {
    await openAlert([canceled], { 'POST /activities/h1/cancel': {} });
    await review(/Cancelar audiência/);
    expect(screen.getByText('10/01/2027, 14:00 · Conciliação')).toBeTruthy();
    await press('Confirmar cancelamento');
    expect(await screen.findByText('Audiência cancelada.')).toBeTruthy();
    expect(server.sent('POST /activities/h1/cancel').map(({ body }) => body)).toEqual([
      { sourceMovementId: 'v-aud' },
    ]);
    expect(server.sent(HANDLED)).toHaveLength(1);
    await gone();
  });

  test('a recusa do servidor aparece, e a revisão continua aberta', async () => {
    await openAlert([canceled], {
      'POST /activities/h1/cancel': new Refusal(409, 'CONFLICT', 'A audiência já foi concluída.'),
    });
    await review(/Cancelar audiência/);
    await press('Confirmar cancelamento');
    expect(await screen.findByText('A audiência já foi concluída.')).toBeTruthy();
    expect(screen.getByText('Sugestão de audiência')).toBeTruthy();
    expect(server.sent(HANDLED)).toHaveLength(0);
  });

  test('audiência cancelada com a sugestão ainda na notificação: a pessoa fica sabendo', async () => {
    await openAlert([canceled], {
      'POST /activities/h1/cancel': {},
      [HANDLED]: new Refusal(500, 'ERRO', 'Falha ao gravar.'),
    });
    await review(/Cancelar audiência/);
    await press('Confirmar cancelamento');
    expect(
      await screen.findByText('Audiência cancelada, mas a sugestão continua na notificação.'),
    ).toBeTruthy();
  });
});

describe('avaliação', () => {
  test('correta agradece; o segundo toque desfaz', async () => {
    const box = inbox([hearingAlert([suggestion()])]);
    await openAlert([suggestion()], {
      ...box.answers,
      [`POST ${IN_ALERT}`]: () => {
        server.on(inbox([hearingAlert([suggestion({ feedback: 'UP' })])]).answers);
      },
      [`DELETE ${IN_ALERT}`]: undefined,
    });
    await review();
    await press('Sugestão correta');
    expect(await screen.findByText('Obrigado! A sugestão foi marcada como correta.')).toBeTruthy();
    expect(server.sent(`POST ${IN_ALERT}`)[0].body).toEqual({ vote: 'UP' });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Sugestão correta' })).toHaveProp(
        'accessibilityHint',
        'Desfaz a avaliação',
      ),
    );
    await press('Sugestão correta');
    await waitFor(() => expect(server.sent(`DELETE ${IN_ALERT}`)).toHaveLength(1));
  });

  test('incorreta fecha a revisão e pode ser desfeita', async () => {
    await openMatter([suggestion()], undefined, {
      [`POST ${IN_MATTER}`]: undefined,
      [`DELETE ${IN_MATTER}`]: undefined,
    });
    await review();
    await press('Sugestão incorreta');
    expect(
      await screen.findByText('Sugestão marcada como incorreta. Ela não será exibida novamente.'),
    ).toBeTruthy();
    expect(server.sent(`POST ${IN_MATTER}`)[0].body).toEqual({ vote: 'DOWN' });
    await gone();
    await fireEvent.press(screen.getByText('Desfazer'));
    await waitFor(() => expect(server.sent(`DELETE ${IN_MATTER}`)).toHaveLength(1));
  });

  test('segurar avalia sem abrir a revisão, e a recusa aparece', async () => {
    chooseFromMenus('Sugestão incorreta');
    await openAlert([suggestion()], {
      [`POST ${IN_ALERT}`]: new Refusal(
        404,
        'HEARING_SUGGESTION_NOT_FOUND',
        'Sugestão não encontrada. Atualize as notificações.',
      ),
    });
    await fireEvent(await chip(), 'longPress');
    expect(openedMenus.map(({ options }) => options)).toEqual([['Sugestão correta', 'Sugestão incorreta']]);
    expect(await screen.findByText('Sugestão não encontrada. Atualize as notificações.')).toBeTruthy();
    expect(screen.queryByText('Sugestão de audiência')).toBeNull();
  });
});
