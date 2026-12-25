import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { Alert } from 'react-native';
import { activityDetail, MEMBERS } from '../dados/filas';
import { chooseFromMenus, openedMenus } from '../menu';
import { act, fireEvent, openScreen, person, Refusal, screen, server, testRouter, waitFor } from '../telas';
import { DeadlineRunScreen } from '@/features/atividades/percurso/DeadlineRunScreen';
import { goBack } from '@/lib/navigation';

const RUN = {
  total: 3,
  items: ['a1', 'a2', 'a3'].map((id) => ({
    id,
    type: 'TASK',
    title: `Atividade ${id}`,
    dueDate: '2026-12-10T00:00:00.000Z',
    startAt: null,
    matterId: null,
    consultationId: null,
  })),
};

const open = async (
  answers: Record<string, unknown> = {},
  { url = '/prazos?escopo=atrasados', me }: { url?: string; me?: ReturnType<typeof person> } = {},
) => {
  await openScreen(
    url,
    { _layout: Stack as ComponentType, prazos: DeadlineRunScreen },
    {
      'GET /workspace/run': RUN,
      'GET /activities/:id': (_request: unknown, [id]: string[]) =>
        activityDetail(id, { title: `Atividade ${id}` }),
      'GET /lookups/members': MEMBERS,
      ...answers,
    },
    { me, others: ['agenda', 'atividades/[id]/editar', 'processos/[id]/index'] },
  );
};

/** O título fica na barra nativa, fora dos textos da tela. */
const findTitle = (title: string) =>
  waitFor(() => expect(screen.container.queryAll((node) => node.props.title === title)).not.toHaveLength(0));

/** A tela mede as páginas e desenha as vizinhas; no teste, as medidas são informadas à mão. */
const WIDTH = 390;
async function measure() {
  const pager = await screen.findByTestId('fila');
  await fireEvent(pager, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: WIDTH, height: 700 } } });
  await fireEvent(pager, 'contentSizeChange', WIDTH * RUN.items.length, 700);
  await scrollTo(0);
}
const scrollTo = (index: number) =>
  fireEvent.scroll(screen.getByTestId('fila'), {
    nativeEvent: {
      contentOffset: { x: WIDTH * index, y: 0 },
      contentSize: { width: WIDTH * RUN.items.length, height: 700 },
      layoutMeasurement: { width: WIDTH, height: 700 },
    },
  });
/** Passa a página com o dedo. */
async function swipeTo(index: number) {
  await scrollTo(index);
  await fireEvent(screen.getByTestId('fila'), 'momentumScrollEnd', {
    nativeEvent: { contentOffset: { x: WIDTH * index, y: 0 } },
  });
}

/** Conclui a atividade à vista, sem resultado. */
async function complete() {
  await fireEvent.press(await screen.findByText('Concluir'));
  await fireEvent.press((await screen.findAllByText('Concluir')).at(-1)!);
}

test('percorre a fila com as setas e com o gesto, mostrando a posição', async () => {
  await open();
  await measure();
  await findTitle('1 de 3 · Atrasados');
  expect(await screen.findByText('Atividade a1')).toBeTruthy();
  expect(screen.getByLabelText('Anterior')).toBeDisabled();
  await fireEvent.press(screen.getByLabelText('Próxima'));
  await scrollTo(1);
  await findTitle('2 de 3 · Atrasados');
  expect(await screen.findByText('Atividade a2')).toBeTruthy();
  await swipeTo(2);
  await findTitle('3 de 3 · Atrasados');
  expect(screen.getByLabelText('Próxima')).toBeDisabled();
  expect(server.sent('GET /workspace/run')[0].query.get('scope')).toBe('overdue');
  // Mudar de página não altera nada.
  expect(server.requests.filter(({ method }) => method !== 'GET')).toEqual([]);
  expect(server.missing).toEqual([]);
});

test('concluir passa à próxima, e a última encerra a fila com o aviso', async () => {
  await open({
    'GET /workspace/run': { total: 2, items: RUN.items.slice(0, 2) },
    'POST /activities/:id/complete': (_request: unknown, [id]: string[]) =>
      activityDetail(id, { status: 'DONE', version: 2 }),
  });
  await measure();
  await complete();
  await findTitle('2 de 2 · Atrasados');
  // A fila é a do começo: a atualização dos dados não pede outra.
  expect(server.sent('GET /workspace/run')).toHaveLength(1);
  await scrollTo(1);
  await screen.findByText('Atividade a2');
  await complete();
  expect(await screen.findByText('Pronto: você passou pelas 2 atividades atrasadas.')).toBeTruthy();
  await waitFor(() => expect(screen).toHavePathname('/agenda'));
  expect(server.requests.filter(({ method }) => method === 'POST').map(({ path }) => path)).toEqual([
    '/activities/a1/complete',
    '/activities/a2/complete',
  ]);
});

test('as ações da barra são sempre as da atividade à vista', async () => {
  const editable = (id: string) => ({ canEdit: id === 'a1', canDelete: true, canComplete: true });
  await open({
    'GET /activities/:id': (_request: unknown, [id]: string[]) =>
      activityDetail(id, { title: `Atividade ${id}`, permissions: editable(id) }),
  });
  await measure();
  await screen.findByText('Atividade a1');
  chooseFromMenus();
  await fireEvent.press(await screen.findByLabelText('Mais ações'));
  await fireEvent.press(screen.getByLabelText('Próxima'));
  await scrollTo(1);
  await screen.findByText('Atividade a2');
  await fireEvent.press(await screen.findByLabelText('Mais ações'));
  expect(openedMenus.map(({ options }) => options.includes('Editar'))).toEqual([true, false]);
});

test('com observações por salvar, sair da página pergunta antes, e o gesto espera', async () => {
  const asked: string[] = [];
  let answer = 'Continuar editando';
  jest.spyOn(Alert, 'alert').mockImplementation((title, _message, buttons) => {
    asked.push(title ?? '');
    buttons?.find((option) => option.text === answer)?.onPress?.();
  });
  await open();
  await measure();
  await screen.findByText('Atividade a1');
  expect(screen.getByTestId('fila').props.scrollEnabled).toBe(true);
  await fireEvent.changeText(screen.getByLabelText('Observações'), 'Falta a procuração.');
  await waitFor(() => expect(screen.getByTestId('fila').props.scrollEnabled).toBe(false));
  await fireEvent.press(screen.getByLabelText('Próxima'));
  expect(asked).toEqual(['Descartar alterações?']);
  await findTitle('1 de 3 · Atrasados');
  expect(screen.getByLabelText('Observações').props.value).toBe('Falta a procuração.');

  answer = 'Descartar alterações';
  await fireEvent.press(screen.getByLabelText('Próxima'));
  await findTitle('2 de 3 · Atrasados');
  await waitFor(() => expect(screen.getByTestId('fila').props.scrollEnabled).toBe(true));
  expect(asked).toHaveLength(2);
  jest.restoreAllMocks();
});

test('de volta a uma atividade já concluída, fechar pergunta antes de perder o que se escreveu', async () => {
  const asked: string[] = [];
  jest.spyOn(Alert, 'alert').mockImplementation((title) => void asked.push(title ?? ''));
  await open(
    { 'POST /activities/a1/complete': activityDetail('a1', { status: 'DONE' }) },
    { url: '/agenda' },
  );
  await testRouter.push('/prazos?escopo=atrasados');
  await measure();
  await screen.findByText('Atividade a1');
  await complete();
  await findTitle('2 de 3 · Atrasados');
  await fireEvent.press(screen.getByLabelText('Anterior'));
  await findTitle('1 de 3 · Atrasados');
  await fireEvent.changeText(screen.getByLabelText('Observações'), 'Falta juntar o comprovante.');
  await waitFor(() => expect(screen.getByTestId('fila').props.scrollEnabled).toBe(false));
  await act(async () => goBack());
  expect(asked).toEqual(['Descartar alterações?']);
  expect(screen).toHavePathname('/prazos');
  jest.restoreAllMocks();
});

test('fechar sai do modo e volta à Agenda', async () => {
  await open({}, { url: '/prazos?escopo=hoje' });
  await findTitle('1 de 3 · Hoje');
  expect(server.sent('GET /workspace/run')[0].query.get('scope')).toBe('today');
  await fireEvent.press(screen.getByText('Fechar'));
  expect(screen).toHavePathname('/agenda');
});

test('quem não pode concluir percorre a fila sem as ações', async () => {
  await open({
    'GET /activities/:id': (_request: unknown, [id]: string[]) =>
      activityDetail(id, {
        title: `Atividade ${id}`,
        permissions: { canEdit: false, canDelete: false, canComplete: false },
      }),
  });
  await measure();
  expect(await screen.findByText('Atividade a1')).toBeTruthy();
  expect(screen.queryByText('Concluir')).toBeNull();
  expect(screen.queryByText('Reagendar')).toBeNull();
  expect(screen.getByLabelText('Próxima')).toBeEnabled();
});

test('fila vazia tem o próprio texto', async () => {
  await open({ 'GET /workspace/run': { total: 0, items: [] } });
  expect(await screen.findByText('Nada para percorrer agora.')).toBeTruthy();
});

test('a falha ao carregar a fila oferece tentar de novo', async () => {
  await open({ 'GET /workspace/run': new Refusal(422) });
  const retry = await screen.findByText('Tentar novamente');
  server.on({ 'GET /workspace/run': RUN });
  await fireEvent.press(retry);
  await findTitle('1 de 3 · Atrasados');
});
