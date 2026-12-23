import { router, Stack, type Href } from 'expo-router';
import { ActionSheetIOS } from 'react-native';
import { NotificationsScreen } from '@/features/notificacoes/NotificationsScreen';
import type { AlertRow } from '@/features/notificacoes/types';
import { alert, certificate, deadline, discontinued, inbox, movement } from '../dados/notificacoes';
import { freezeToday } from '../relogio';
import { act, fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';

// A linha de verdade depende da camada nativa de gestos: aqui, `swipe` faz o que ela faz ao ser arrastada.
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const { useImperativeHandle } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    SwipeDirection: { LEFT: 'left', RIGHT: 'right' },
    default: function Swipeable({
      ref,
      children,
      enabled,
      onSwipeableWillOpen,
    }: {
      ref: React.Ref<{ close: () => void }>;
      children: React.ReactNode;
      enabled: boolean;
      onSwipeableWillOpen: (direction: string) => void;
    }) {
      useImperativeHandle(ref, () => ({ close: () => undefined }));
      const props = { onSwipe: enabled ? onSwipeableWillOpen : undefined };
      return <View {...props}>{children}</View>;
    },
  };
});

const ROWS = [deadline, movement, discontinued, certificate];
const OTHERS = ['atividades/[id]/index', 'processos/[id]/index', 'publicacoes', 'perfil/notificacoes'];

function open(
  rows: AlertRow[] = ROWS,
  answers: Parameters<typeof openScreen>[2] = {},
  { url = '/notificacoes', me }: { url?: string; me?: ReturnType<typeof person> } = {},
) {
  const box = inbox(rows);
  const opened = openScreen(
    url,
    { _layout: Stack, notificacoes: NotificationsScreen },
    { ...box.answers, ...answers },
    { others: OTHERS, me },
  );
  return opened.then(() => box);
}
const row = (name: RegExp) => screen.findByRole('button', { name });
const header = (name: string) => screen.findByRole('button', { name });
/** As marcas à direita ficam escondidas do VoiceOver, que tem as mesmas ações na linha. */
const mark = (label: string, index = 0) =>
  screen.getAllByLabelText(label, { includeHiddenElements: true })[index];
const lists = () => server.sent('GET /alerts').map(({ query }) => Object.fromEntries(query));
/** Fecha a folha aberta: o X, ou o fundo escuro. */
const closeSheet = () => fireEvent.press(screen.getAllByRole('button', { name: 'Fechar' })[0]);
/** Título na barra nativa. */
const title = () =>
  screen.container
    .queryAll(({ type }) => type === 'RNSScreenStackHeaderConfig')
    .map(({ props }) => props.title as string)
    .at(-1);
/** Puxa a lista para baixo e espera as novas tentativas de quem está sem internet. */
const pull = () =>
  act(async () => {
    screen.getByTestId('notificacoes').props.refreshControl.props.onRefresh();
    await jest.advanceTimersByTimeAsync(10_000);
  });
/** Escolhe no menu nativo e devolve o que ele mostrou. */
function choose(label: string) {
  const shown: { options: string[]; disabled: string[] }[] = [];
  jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((sheet, callback) => {
    const disabled = (sheet.disabledButtonIndices ?? []).map((index) => sheet.options[index]);
    shown.push({ options: sheet.options, disabled });
    callback(sheet.options.indexOf(label));
  });
  return shown;
}
beforeEach(() => void freezeToday());
afterEach(() => jest.restoreAllMocks());

describe('a lista', () => {
  test('mostra as notificações por dia, com o vínculo e sem nomes de sistemas', async () => {
    await open([
      ...ROWS,
      alert('antiga', {
        title: 'Tarefa concluída',
        createdAt: '2026-01-10T12:00:00.000Z',
        readAt: '2026-01-10T13:00:00.000Z',
      }),
    ]);
    expect(await screen.findByText('Hoje')).toBeTruthy();
    expect(screen.getByText('Anteriores')).toBeTruthy();
    expect(screen.queryByText('Ontem')).toBeNull();
    expect(screen.getByText('Contestação · 0001234-56.2026.8.26.0001 · Souza x Banco Exemplo')).toBeTruthy();
    expect(screen.getByText('Certificado da conta de cobrança vencido: Conta principal')).toBeTruthy();
    expect(screen.getByText(/^[45] min$/)).toBeTruthy();
    // O VoiceOver ouve a situação, o assunto e tudo o que está escrito.
    expect(
      await row(
        /^Não lida\. Importante\. Agenda\. Prazo se aproximando: Contestação\. Contestação · .*Prazo em/,
      ),
    ).toBeTruthy();
    expect(await row(/^Andamentos\. Novo andamento recebido/)).toBeTruthy();
    expect(lists()).toEqual([{ limit: '30' }]);
    expect(server.missing).toEqual([]);
  });

  test('as abas mostram quantas faltam ler em cada assunto', async () => {
    await open();
    expect(await screen.findByRole('tab', { name: 'Todas, 3' })).toBeSelected();
    for (const name of [
      'Importantes, 1',
      'Publicações',
      'Andamentos',
      'Processos',
      'Agenda, 1',
      'Financeiro, 1',
    ])
      expect(screen.getByRole('tab', { name })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: /Conexões/ })).toBeNull();
  });

  test('aba e leitura filtram no servidor, e cada lista vazia diz o que não há', async () => {
    await open();
    await fireEvent.press(await screen.findByRole('tab', { name: /^Tarefas/ }));
    expect(await screen.findByText('Nenhuma notificação nesta categoria')).toBeTruthy();
    await fireEvent.press(screen.getByText('Não lidas'));
    expect(await screen.findByText('Nenhuma notificação não lida nesta categoria')).toBeTruthy();
    await fireEvent.press(screen.getByRole('tab', { name: /^Importantes/ }));
    expect(await row(/Prazo se aproximando/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Lidas'));
    expect(await screen.findByText('Nenhuma notificação importante lida')).toBeTruthy();
    expect(lists().slice(1)).toEqual([
      { category: 'TASK', limit: '30' },
      { category: 'TASK', unread: 'true', limit: '30' },
      { important: 'true', unread: 'true', limit: '30' },
      { important: 'true', read: 'true', limit: '30' },
    ]);
  });

  test('sem nenhuma notificação, está tudo em dia', async () => {
    await open([]);
    expect(await screen.findByText('Tudo em dia')).toBeTruthy();
    expect(await header('Marcar todas como lidas')).toBeDisabled();
  });

  test('continua ao rolar até o fim', async () => {
    const many = Array.from({ length: 42 }, (_, index) => alert(`n${index}`));
    await open(many);
    const first = await screen.findByText('Aviso n0');
    expect(screen.queryByText('Aviso n41')).toBeNull();
    await fireEvent(first, 'endReached');
    await waitFor(() => expect(lists().at(-1)).toEqual({ limit: '30', cursor: '30' }));
    await fireEvent(first, 'endReached');
    // Não há mais o que pedir.
    expect(lists()).toHaveLength(2);
  });

  test('sem internet, avisa e tenta de novo', async () => {
    await open(ROWS, { 'GET /alerts': new Refusal(400, 'ERRO', 'Não deu certo agora.') });
    expect(await screen.findByText('Não deu certo agora.')).toBeTruthy();
    server.offline = true;
    await fireEvent.press(screen.getByText('Tentar novamente'));
    await act(async () => jest.advanceTimersByTimeAsync(10_000));
    expect(await screen.findByText('Você está sem conexão')).toBeTruthy();
    server.offline = false;
    server.on(inbox(ROWS).answers);
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await row(/Prazo se aproximando/)).toBeTruthy();
  });

  test('sem internet com a lista já carregada, ela continua na tela com um aviso', async () => {
    await open();
    await row(/Prazo se aproximando/);
    server.offline = true;
    await pull();
    expect(await screen.findByText('Sem conexão. Mostrando as últimas notificações.')).toBeTruthy();
    expect(await row(/Prazo se aproximando/)).toBeTruthy();
  });
});

describe('abrir', () => {
  test('leva ao registro e marca como lida com a data vista', async () => {
    await open();
    await fireEvent.press(await row(/Prazo se aproximando/));
    await waitFor(() => expect(screen).toHavePathname('/atividades/t-contestacao'));
    expect(server.sent('POST /alerts/a-prazo/read').map(({ body }) => body)).toEqual([
      { createdAt: deadline.createdAt },
    ]);
  });

  test('a que já foi lida só abre, no andamento certo', async () => {
    await open();
    await fireEvent.press(await row(/Novo andamento recebido/));
    await waitFor(() => expect(screen).toHavePathname('/processos/p-souza'));
    expect(screen).toHaveSearchParams({ id: 'p-souza', secao: 'andamentos', andamento: 'v-1' });
    expect(server.sent('POST /alerts/a-andamento/read')).toHaveLength(0);
  });

  test('sem tela no app, mostra o texto inteiro e onde o item está', async () => {
    await open();
    await fireEvent.press(await row(/Certificado da conta de cobrança/));
    expect(await screen.findByText('Este item está disponível no Orvya pelo computador.')).toBeTruthy();
    expect(screen.getByText(/^Financeiro · \d\d\/\d\d\/\d{4} às \d\d:\d\d$/)).toBeTruthy();
    expect(server.sent('POST /alerts/a-conta/read')).toHaveLength(1);
    expect(screen).toHavePathname('/notificacoes');
  });

  test('sem registro nenhum, mostra só o texto', async () => {
    await open();
    await fireEvent.press(await row(/Recursos descontinuados/));
    expect(await screen.findAllByText(/estão preservados até 20\/01\/2027/)).toHaveLength(2);
    expect(screen.queryByText(/pelo computador|não tem acesso/)).toBeNull();
    await closeSheet();
    await waitFor(() => expect(screen.getAllByText(/estão preservados/)).toHaveLength(1));
  });

  test('sem permissão, explica em vez de abrir uma tela vazia', async () => {
    const me = person({
      membership: { profile: 'COLLABORATOR', isAdmin: false },
    });
    await open([alert('a-pub', { title: '3 novas publicações', link: '/app/publications' })], {}, { me });
    await fireEvent.press(await row(/3 novas publicações/));
    expect(await screen.findByText(/Seu perfil não tem acesso a este item/)).toBeTruthy();
    expect(screen).toHavePathname('/notificacoes');
  });

  test('pelo aviso do iPhone, abre com o texto por cima da lista', async () => {
    await open(ROWS, { 'GET /alerts/a-geral': discontinued }, { url: '/notificacoes?aviso=a-geral' });
    expect(await screen.findAllByText(/estão preservados até 20\/01\/2027/)).toHaveLength(2);
    await closeSheet();
    await waitFor(() => expect(screen).toHaveSearchParams({}));
    // Outro aviso tocado com a tela aberta troca o texto.
    server.on({ 'GET /alerts/a-sumiu': new Refusal(404, 'NOT_FOUND', 'Recurso não encontrado.') });
    await act(async () => router.navigate('/notificacoes?aviso=a-sumiu' as Href));
    expect(await screen.findByText('Registro não encontrado')).toBeTruthy();
  });
});

describe('uma notificação', () => {
  test('a bolinha marca como lida na hora, e a linha fica no lugar para desfazer', async () => {
    await open();
    await fireEvent.press(await screen.findByText('Não lidas'));
    await row(/Prazo se aproximando/);
    await fireEvent.press(mark('Marcar como lida'));
    expect(await row(/^Importante\. Agenda\. Prazo se aproximando/)).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Todas, 2' })).toBeTruthy());
    // A lista do servidor já não a traz, e ela continua aqui.
    await waitFor(() => expect(lists().length).toBeGreaterThan(2));
    expect(await row(/^Importante\. Agenda\. Prazo se aproximando/)).toBeTruthy();
    await fireEvent.press(mark('Marcar como não lida'));
    expect(await row(/^Não lida\. Importante\. Agenda\. Prazo/)).toBeTruthy();
    expect(server.sent('POST /alerts/a-prazo/unread')).toHaveLength(1);
  });

  test('o servidor recusa: volta como estava e mostra o motivo', async () => {
    await open(ROWS, { 'POST /alerts/a-prazo/read': new Refusal(409, 'CONFLICT', 'Tente mais tarde.') });
    await row(/Prazo se aproximando/);
    await fireEvent.press(mark('Marcar como lida'));
    expect(await screen.findByText('Tente mais tarde.')).toBeTruthy();
    expect(await row(/^Não lida\. Importante\. Agenda/)).toBeTruthy();
  });

  test('importante e leitura mudam ao mesmo tempo, e a recusa de uma não desfaz a outra', async () => {
    await open(ROWS, {
      'PATCH /alerts/a-prazo/important': new Refusal(500, 'ERRO', 'Falha ao gravar.'),
    });
    await row(/Prazo se aproximando/);
    await fireEvent.press(mark('Remover dos importantes'));
    await fireEvent.press(mark('Marcar como lida'));
    expect(await row(/^Importante\. Agenda\. Prazo se aproximando/)).toBeTruthy();
    expect(server.sent('PATCH /alerts/a-prazo/important').map(({ body }) => body)).toEqual([
      { important: false },
    ]);
    expect(server.sent('POST /alerts/a-prazo/read')).toHaveLength(1);
  });

  test('toques repetidos mandam um pedido só', async () => {
    await open();
    await row(/Prazo se aproximando/);
    const button = mark('Marcar como lida');
    await act(async () => {
      button.props.onClick();
      button.props.onClick();
    });
    await waitFor(() => expect(server.sent('POST /alerts/a-prazo/read')).toHaveLength(1));
    expect(server.sent('POST /alerts/a-prazo/unread')).toHaveLength(0);
  });

  test('arrastar para a direita troca a leitura; para a esquerda, guarda nos importantes', async () => {
    await open();
    const line = await row(/Novo andamento recebido/);
    await fireEvent(line, 'swipe', 'right');
    await waitFor(() => expect(server.sent('POST /alerts/a-andamento/unread')).toHaveLength(1));
    await fireEvent(line, 'swipe', 'left');
    await waitFor(() =>
      expect(server.sent('PATCH /alerts/a-andamento/important')[0].body).toEqual({ important: true }),
    );
  });

  test('o toque longo e o VoiceOver oferecem as mesmas ações', async () => {
    const shown = choose('Marcar como não lida');
    await open();
    const line = await row(/Novo andamento recebido/);
    await fireEvent(line, 'longPress');
    expect(shown[0].options).toEqual([
      'Marcar como não lida',
      'Marcar como importante',
      'Selecionar',
      'Cancelar',
    ]);
    await waitFor(() => expect(server.sent('POST /alerts/a-andamento/unread')).toHaveLength(1));
    await fireEvent(line, 'accessibilityAction', {
      nativeEvent: { actionName: 'Marcar como importante' },
    });
    await waitFor(() => expect(server.sent('PATCH /alerts/a-andamento/important')).toHaveLength(1));
  });

  test('um novo andamento no mesmo aviso volta a aparecer como não lido', async () => {
    let fresh = false;
    await open([movement], {
      'GET /alerts': () => ({
        items: [fresh ? { ...movement, createdAt: new Date().toISOString(), readAt: null } : movement],
        nextCursor: null,
        total: 1,
      }),
    });
    await row(/^Andamentos\. Novo andamento/);
    await fireEvent.press(mark('Marcar como não lida'));
    await fireEvent.press(mark('Marcar como lida'));
    fresh = true;
    await pull();
    expect(await row(/^Não lida\. Andamentos\. Novo andamento/)).toBeTruthy();
  });
});

describe('todas de uma vez', () => {
  test('marca como lidas só as da aba aberta', async () => {
    await open();
    await fireEvent.press(await screen.findByRole('tab', { name: /^Agenda/ }));
    await row(/Prazo se aproximando/);
    await fireEvent.press(await header('Marcar todas como lidas'));
    expect(await screen.findByText('Notificações marcadas como lidas.')).toBeTruthy();
    expect(server.sent('POST /alerts/read-all').map(({ body }) => body)).toEqual([{ category: 'CALENDAR' }]);
    expect(await row(/^Importante\. Agenda/)).toBeTruthy();
    expect(await header('Marcar todas como lidas')).toBeDisabled();
    expect(screen.getByRole('tab', { name: 'Todas, 2' })).toBeTruthy();
  });

  test('marca como não lidas pelo menu, e a recusa aparece', async () => {
    const shown = choose('Marcar todas como não lidas');
    await open(ROWS, { 'POST /alerts/unread-all': new Refusal(503, 'ERRO', 'Sistema em manutenção.') });
    await row(/Prazo se aproximando/);
    await fireEvent.press(await header('Mais opções'));
    expect(await screen.findByText('Sistema em manutenção.')).toBeTruthy();
    server.on(inbox(ROWS).answers);
    await fireEvent.press(await header('Mais opções'));
    expect(await screen.findByText('Notificações marcadas como não lidas.')).toBeTruthy();
    expect(server.sent('POST /alerts/unread-all').at(-1)?.body).toEqual({});
    expect(shown[0]).toEqual({
      options: ['Marcar todas como não lidas', 'Selecionar', 'Preferências de notificação', 'Cancelar'],
      disabled: [],
    });
  });

  test('sem lidas na aba, não há o que desfazer; o menu leva às preferências', async () => {
    const shown = choose('Preferências de notificação');
    await open([deadline]);
    await row(/Prazo se aproximando/);
    await fireEvent.press(await header('Mais opções'));
    expect(shown[0].disabled).toEqual(['Marcar todas como não lidas']);
    await waitFor(() => expect(screen).toHavePathname('/perfil/notificacoes'));
  });
});

describe('seleção', () => {
  const select = async (...names: RegExp[]) => {
    choose('Selecionar');
    await row(/Prazo se aproximando/);
    await fireEvent.press(await header('Mais opções'));
    for (const name of names) await fireEvent.press(await row(name));
  };

  test('aplica a ação só nas que mudam e sai da seleção', async () => {
    await open();
    await select(/Prazo se aproximando/, /Novo andamento/, /Recursos descontinuados/);
    expect(title()).toBe('3 selecionadas');
    expect(await row(/Prazo se aproximando/)).toBeSelected();
    await fireEvent.press(screen.getByRole('button', { name: 'Marcar como lidas' }));
    expect(await screen.findByText('2 de 2 registros processados.')).toBeTruthy();
    expect(server.sent('POST /alerts/a-andamento/read')).toHaveLength(0);
    expect(server.sent('POST /alerts/a-geral/read')[0].body).toEqual({ createdAt: discontinued.createdAt });
    await waitFor(() => expect(title()).toBe('Notificações'));
    expect(await row(/^Importante\. Agenda\. Prazo/)).not.toBeSelected();
  });

  test('as que falharam continuam selecionadas, com o motivo', async () => {
    await open(ROWS, { 'POST /alerts/a-prazo/read': new Refusal(500, 'ERRO', 'Falha ao gravar.') });
    await select(/Prazo se aproximando/, /Recursos descontinuados/);
    await fireEvent.press(screen.getByRole('button', { name: 'Marcar como lidas' }));
    expect(await screen.findByText('1 de 2 registros processados.')).toBeTruthy();
    expect(screen.getByText(/Os registros com falha continuam selecionados\./)).toBeTruthy();
    await waitFor(() => expect(title()).toBe('1 selecionada'));
    expect(await row(/Prazo se aproximando/)).toBeSelected();
  });

  test('as outras ações ficam no menu, e só as que fazem sentido', async () => {
    await open();
    await select(/Prazo se aproximando/);
    const shown = choose('Remover dos importantes');
    await fireEvent.press(await header('Mais ações'));
    expect(shown[0].options).toEqual(['Remover dos importantes', 'Cancelar']);
    await waitFor(() =>
      expect(server.sent('PATCH /alerts/a-prazo/important')[0]?.body).toEqual({ important: false }),
    );
  });

  test('"Todas" vale para o filtro inteiro, e não só para o que já apareceu', async () => {
    const many = [deadline, ...Array.from({ length: 149 }, (_, index) => alert(`n${index}`))];
    await open(many);
    await select();
    await fireEvent.press(await header('Selecionar todas'));
    expect(await screen.findByText('150 registros selecionados.')).toBeTruthy();
    expect(title()).toBe('150 selecionadas');
    expect(lists().filter(({ limit }) => limit === '100')).toEqual([
      { limit: '100' },
      { limit: '100', cursor: '100' },
    ]);
    await fireEvent.press(await header('Limpar seleção'));
    expect(title()).toBe('Selecionar');
    expect(screen.getByRole('button', { name: 'Marcar como lidas' })).toBeDisabled();
  });

  test('trocar de aba ou cancelar encerra a seleção', async () => {
    await open();
    await select(/Prazo se aproximando/);
    await fireEvent.press(await header('Cancelar'));
    expect(title()).toBe('Notificações');
    await select(/Prazo se aproximando/);
    expect(title()).toBe('1 selecionada');
    await fireEvent.press(screen.getByRole('tab', { name: /^Importantes/ }));
    expect(title()).toBe('Notificações');
    expect(await row(/Prazo se aproximando/)).not.toBeSelected();
  });
});

test('num escritório só para consulta, a leitura continua funcionando', async () => {
  await open(ROWS, {}, { me: person({ tenant: { readOnly: true } }) });
  await row(/Prazo se aproximando/);
  await fireEvent.press(mark('Marcar como lida'));
  await waitFor(() => expect(server.sent('POST /alerts/a-prazo/read')).toHaveLength(1));
});
