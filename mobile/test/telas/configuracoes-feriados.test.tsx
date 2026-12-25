import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { answerAlert, holidaysOf } from '../dados/configuracoes';
import { chooseFromMenus, openedMenus } from '../menu';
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
import { HolidayFormScreen } from '@/features/configuracoes/feriados/HolidayFormScreen';
import { HolidaysScreen } from '@/features/configuracoes/feriados/HolidaysScreen';
import { dayMonthLabel } from '@/lib/calendar';
import { todayIso } from '@/lib/format';

const ROUTES = {
  _layout: Stack as ComponentType,
  'configuracoes/feriados/index': HolidaysScreen,
  'configuracoes/feriados/novo': HolidayFormScreen,
};
const LIST = '/configuracoes/feriados';
const YEAR = Number(todayIso().slice(0, 4));
/** O dia de hoje no calendário: o toque já aplica e fecha. Dia e mês, porque a grade traz dias dos meses vizinhos. */
const TODAY = new RegExp(`(^|\\D)${dayMonthLabel(todayIso())}`);

const open = (url = LIST, answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(
    url,
    ROUTES,
    {
      'GET /holidays': ({ query }: ServerRequest) => holidaysOf(Number(query.get('year'))),
      ...answers,
    },
    options,
  );

const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole('button', { name }));

afterEach(() => jest.restoreAllMocks());

test('mostra os nacionais e os do escritório por mês; só os do escritório saem', async () => {
  await open();
  expect(await screen.findByText('Confraternização Universal')).toBeTruthy();
  expect(screen.getByText('Janeiro')).toBeTruthy();
  expect(screen.getByText(`01/01/${YEAR}`)).toBeTruthy();
  expect(screen.getByText('Nacional')).toBeTruthy();
  expect(screen.getByText('Julho')).toBeTruthy();
  expect(screen.getByText(`14/07/${YEAR} · Campinas/SP`)).toBeTruthy();
  expect(screen.getByText('Municipal')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Remover Confraternização Universal' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Remover Aniversário da cidade' })).toBeTruthy();
  expect(server.missing).toEqual([]);
});

test('troca o ano entre o passado e os dois próximos', async () => {
  await open();
  await screen.findByText(`01/01/${YEAR}`);
  expect(screen.getAllByRole('tab').map((tab) => tab.props.accessibilityLabel)).toEqual(
    [YEAR - 1, YEAR, YEAR + 1, YEAR + 2].map(String),
  );
  await fireEvent.press(screen.getByRole('tab', { name: String(YEAR + 1) }));
  expect(await screen.findByText(`01/01/${YEAR + 1}`)).toBeTruthy();
  expect(server.sent('GET /holidays').map(({ query }) => query.get('year'))).toEqual([
    String(YEAR),
    String(YEAR + 1),
  ]);
});

test('ano sem feriados', async () => {
  await open(LIST, { 'GET /holidays': [] });
  expect(await screen.findByText('Nenhum feriado neste ano')).toBeTruthy();
});

test('falha ao carregar mostra "Tentar novamente"', async () => {
  await open(LIST, { 'GET /holidays': new Refusal(422, 'ERRO', 'Tente em instantes.') });
  expect(await screen.findByText('Tente em instantes.')).toBeTruthy();
  server.on({ 'GET /holidays': holidaysOf(YEAR) });
  await press('Tentar novamente');
  expect(await screen.findByText('Aniversário da cidade')).toBeTruthy();
});

test('escritório só para consulta: vê os feriados, sem adicionar nem remover', async () => {
  await open(LIST, {}, { me: person({ tenant: { readOnly: true } }) });
  expect(await screen.findByText('Aniversário da cidade')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Adicionar feriado' })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Remover/ })).toBeNull();
});

test('remove com a pergunta do web', async () => {
  const alert = answerAlert('Remover');
  await open(LIST, { 'DELETE /holidays/f-cidade': undefined });
  await press('Remover Aniversário da cidade');
  expect(alert.mock.calls[0].slice(0, 2)).toEqual([
    'Remover feriado',
    `Aniversário da cidade (14/07/${YEAR}) deixa de ser pulado nas novas contagens de prazo.`,
  ]);
  expect(await screen.findByText('Feriado removido.')).toBeTruthy();
  expect(server.sent('DELETE /holidays/f-cidade')).toHaveLength(1);
  await waitFor(() => expect(server.sent('GET /holidays')).toHaveLength(2));
});

test('confere o nome e a data antes de enviar', async () => {
  await open('/configuracoes/feriados/novo');
  await press('Salvar');
  expect(await screen.findByText('Obrigatório')).toBeTruthy();
  expect(screen.getByText('Informe a data')).toBeTruthy();
  expect(screen.getByText('Nome, Data')).toBeTruthy();
  expect(server.sent('POST /holidays')).toEqual([]);
});

test('cadastra e lembra a abrangência e o local no próximo', async () => {
  await open(LIST, { 'POST /holidays': holidaysOf(YEAR)[1] });
  await press('Adicionar feriado');
  await fireEvent.changeText(await screen.findByLabelText('Nome'), ' Padroeira da cidade ');
  await press('Data, obrigatório');
  await press(TODAY);
  chooseFromMenus('Municipal');
  await press('Abrangência');
  expect(openedMenus).toMatchObject([{ selected: 'Forense (tribunal ou comarca)' }]);
  await press('Estado');
  await fireEvent.changeText(screen.getByLabelText('Pesquisar'), 'sp');
  await press('SP');
  await fireEvent.changeText(screen.getByLabelText('Cidade'), 'Campinas');
  await press('Salvar');
  expect(await screen.findByText('Feriado cadastrado.')).toBeTruthy();
  expect(server.sent('POST /holidays')[0].body).toEqual({
    name: 'Padroeira da cidade',
    date: todayIso(),
    scope: 'MUNICIPAL',
    uf: 'SP',
    city: 'Campinas',
  });
  await waitFor(() => expect(screen).toHavePathname(LIST));
  await press('Adicionar feriado');
  expect((await screen.findByLabelText('Cidade')).props.value).toBe('Campinas');
  expect(screen.getByRole('button', { name: 'Abrangência' }).props.accessibilityValue.text).toBe('Municipal');
  expect(screen.getByRole('button', { name: 'Estado' }).props.accessibilityValue.text).toBe('SP');
  expect(screen.getByLabelText('Nome').props.value).toBe('');
});

test('sem local, envia vazio, e a recusa vira aviso', async () => {
  await open('/configuracoes/feriados/novo', {
    'POST /holidays': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'date', message: 'Data inválida' }],
    }),
  });
  await fireEvent.changeText(await screen.findByLabelText('Nome'), 'Dia da Justiça');
  await press('Data, obrigatório');
  await press(TODAY);
  await press('Salvar');
  expect(await screen.findByText('Data inválida')).toBeTruthy();
  expect(server.sent('POST /holidays')[0].body).toMatchObject({ scope: 'FORENSE', uf: null, city: null });
});
