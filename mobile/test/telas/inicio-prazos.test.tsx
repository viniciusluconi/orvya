import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { ActionSheetIOS } from 'react-native';
import { activityDetail, MEMBERS } from '../dados/inicio';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { DeadlineRunScreen } from '@/features/inicio/DeadlineRunScreen';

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
    { me, others: ['inicio', 'atividades/[id]/editar', 'processos/[id]/index'] },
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
  await waitFor(() => expect(screen).toHavePathname('/inicio'));
  expect(server.requests.filter(({ method }) => method === 'POST').map(({ path }) => path)).toEqual([
    '/activities/a1/complete',
    '/activities/a2/complete',
  ]);
});

test('as ações da barra são sempre as da atividade à vista', async () => {
  const titles: (string | undefined)[] = [];
  const menu = jest
    .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
    .mockImplementation(({ title }) => void titles.push(title));
  await open();
  await measure();
  await screen.findByText('Atividade a1');
  await fireEvent.press(await screen.findByLabelText('Mais ações'));
  await fireEvent.press(screen.getByLabelText('Próxima'));
  await scrollTo(1);
  await screen.findByText('Atividade a2');
  await fireEvent.press(await screen.findByLabelText('Mais ações'));
  expect(titles).toEqual(['Atividade a1', 'Atividade a2']);
  menu.mockRestore();
});

test('fechar sai do modo e volta ao Início', async () => {
  await open({}, { url: '/prazos?escopo=hoje' });
  await findTitle('1 de 3 · Hoje');
  expect(server.sent('GET /workspace/run')[0].query.get('scope')).toBe('today');
  await fireEvent.press(screen.getByText('Fechar'));
  expect(screen).toHavePathname('/inicio');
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
