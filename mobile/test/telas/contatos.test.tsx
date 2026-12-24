import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { Linking } from 'react-native';
import { ANA, listItem, PADARIA } from '../dados/contatos';
import { answerAlert } from '../dados/processos';
import { chooseFromMenus } from '../menu';
import { act, fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import type { SwipeAction } from '@/components/SwipeRow';
import { ContactsScreen } from '@/features/contatos/ContactsScreen';
import { confirm } from '@/lib/dialogs';

jest.mock('@/lib/dialogs', () => ({
  ...jest.requireActual('@/lib/dialogs'),
  confirm: jest.fn(async () => true),
}));

/** O arrasto não existe nos testes: ficam guardadas as ações que cada linha oferece ao puxar para a direita. */
const mockLeading: SwipeAction[][] = [];
jest.mock('@/components/SwipeRow', () => ({
  SwipeRow: ({ leading, children }: { leading: SwipeAction[]; children: React.ReactNode }) => {
    mockLeading.push(leading);
    return children;
  },
}));

const page = (items: unknown[], extra = {}) => ({
  items,
  nextCursor: null,
  total: items.length,
  totalAll: 2,
  ...extra,
});

const openList = (answers = {}, options = {}) =>
  openScreen(
    '/contatos',
    { _layout: Stack as ComponentType, 'contatos/index': ContactsScreen },
    {
      'GET /contacts': page([listItem(ANA), listItem(PADARIA)]),
      'GET /saved-views': [],
      'GET /tags': [{ id: 't-vip', name: 'VIP', color: 'blue' }],
      ...answers,
    },
    {
      others: ['contatos/[id]/index', 'contatos/[id]/editar', 'contatos/novo', 'contatos/mensagem'],
      ...options,
    },
  );

/** No menu, o espaço depois do DDD não quebra a linha. */
const [MOBILE, WHATSAPP] = ['(11)\u00a098765-4321', '(11)\u00a091234-5678'];
const row = () => screen.getByRole('button', { name: /^Ana Souza Lima, Pessoa física/ });
const hold = () => fireEvent(row(), 'longPress');

beforeEach(() => {
  jest.clearAllMocks();
  mockLeading.length = 0;
});
afterEach(() => jest.restoreAllMocks());

test('mostra os contatos, lidos como uma frase, e abre a ficha', async () => {
  await openList();
  expect(await screen.findByText('Ana Souza Lima')).toBeTruthy();
  expect(screen.getByText('Aninha · (11) 98765-4321 · ana.lima@exemplo.com.br')).toBeTruthy();
  expect(screen.getAllByText('Cliente')).toHaveLength(1);
  expect(screen.getByText('VIP')).toBeTruthy();
  // Sem telefone nem e-mail, a linha mostra o apelido; o documento só entra quando não há mais nada.
  expect(screen.getByText('Pão Bom')).toBeTruthy();
  expect(row()).toHaveProp(
    'accessibilityLabel',
    'Ana Souza Lima, Pessoa física, Cliente, Aninha, (11) 98765-4321, ana.lima@exemplo.com.br, Etiquetas: VIP',
  );
  expect(server.sent('GET /contacts')[0].query.get('limit')).toBe('30');
  expect(screen.getByRole('button', { name: 'Adicionar contato' })).toBeTruthy();
  await fireEvent.press(row());
  expect(screen).toHavePathname('/contatos/c-ana');
  expect(server.missing).toEqual([]);
});

test('pesquisa e filtra, e "Limpar filtros" volta à lista inteira', async () => {
  await openList();
  await screen.findByText('Ana Souza Lima');
  await fireEvent.changeText(screen.getByLabelText('Pesquisar contatos'), ' ana ');
  await waitFor(() => expect(server.sent('GET /contacts').at(-1)!.query.get('q')).toBe('ana'));

  await fireEvent.press(screen.getByText('Filtrar'));
  await fireEvent.press(await screen.findByRole('button', { name: 'Tipo' }));
  await fireEvent.press((await screen.findAllByText('Cliente')).at(-1)!);
  await fireEvent.press(screen.getByText('Aplicar'));
  await waitFor(() => expect(server.sent('GET /contacts').at(-1)!.query.get('isClient')).toBe('true'));
  // O filtro soma com a pesquisa.
  expect(server.sent('GET /contacts').at(-1)!.query.get('q')).toBe('ana');
  expect(await screen.findByText('2 contatos')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: 'Remover Tipo: Cliente' }));
  await waitFor(() => expect(screen.queryByText('Tipo: Cliente')).toBeNull());

  await fireEvent.press(screen.getByText('Limpar filtros'));
  await waitFor(() => expect(screen.queryByText('Limpar filtros')).toBeNull());
  expect(screen.getByLabelText('Pesquisar contatos')).toHaveDisplayValue('');
});

test('abrir uma visão troca todos os filtros', async () => {
  await openList({
    'GET /saved-views': [
      {
        id: 'v-1',
        name: 'Clientes VIP',
        visibility: 'OFFICE',
        config: { params: { isClient: 'true', tagIds: 't-vip', cols: 'email' } },
      },
    ],
  });
  await screen.findByText('Ana Souza Lima');
  await fireEvent.press(screen.getByText('Meus contatos'));
  await waitFor(() => expect(server.sent('GET /contacts').at(-1)!.query.get('mine')).toBe('true'));

  await fireEvent.press(await screen.findByText('Clientes VIP'));
  await waitFor(() => expect(server.sent('GET /contacts').at(-1)!.query.get('tagIds')).toBe('t-vip'));
  expect(server.sent('GET /contacts').at(-1)!.query.has('mine')).toBe(false);
  expect(await screen.findByText('Etiquetas: VIP')).toBeTruthy();
});

test('segurar a linha oferece cada número para ligar, sem o fax, e o WhatsApp vai para a mensagem', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await openList();
  await screen.findByText('Ana Souza Lima');
  const menus = chooseFromMenus(`Ligar para ${MOBILE}`, 'WhatsApp');
  await hold();
  expect(menus[0].options).toEqual([
    `Ligar para ${MOBILE}`,
    `Ligar para ${WHATSAPP}`,
    'WhatsApp',
    'Enviar e-mail',
    'Editar',
    'Excluir',
  ]);
  expect(menus[0].destructive).toEqual(['Excluir']);
  expect(open).toHaveBeenCalledWith('tel:11987654321');

  await hold();
  await waitFor(() => expect(screen).toHavePathname('/contatos/mensagem'));
  expect(screen).toHaveSearchParams({ contato: 'c-ana', contatoNome: 'Ana Souza Lima', canal: 'whatsapp' });
});

test('com um número só, o menu diz "Ligar" e já liga', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await openList({ 'GET /contacts': page([{ ...listItem(ANA), phones: ANA.phones.slice(0, 1) }]) });
  await screen.findByText('Ana Souza Lima');
  const menus = chooseFromMenus('Ligar');
  await hold();
  expect(menus[0].options).toEqual(['Ligar', 'WhatsApp', 'Enviar e-mail', 'Editar', 'Excluir']);
  expect(open).toHaveBeenCalledWith('tel:11987654321');
});

test('ao arrastar a linha, "Ligar" pergunta para qual número, com o tipo de cada um', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await openList({ 'GET /contacts': page([listItem(ANA)]) });
  await screen.findByText('Ana Souza Lima');
  const alert = answerAlert('(11) 91234-5678 · WhatsApp');
  await act(async () => mockLeading.at(-1)![0].onPress());
  const [title, , buttons] = alert.mock.lastCall!;
  expect(title).toBe('Ligar');
  expect(buttons?.map(({ text }) => text)).toEqual([
    '(11) 98765-4321 · Celular pessoal',
    '(11) 91234-5678 · WhatsApp',
    'Cancelar',
  ]);
  expect(open).toHaveBeenCalledWith('tel:11912345678');
});

test('exclui com confirmação e deixa desfazer', async () => {
  await openList({
    'DELETE /contacts/c-ana': undefined,
    'POST /trash/CONTACT/c-ana/restore': { id: 'c-ana' },
  });
  await screen.findByText('Ana Souza Lima');
  await fireEvent(row(), 'accessibilityAction', { nativeEvent: { actionName: 'Excluir' } });
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({ title: 'Excluir contato', message: expect.stringContaining('Ana Souza Lima') }),
  );
  expect(await screen.findByText('O contato foi excluído.')).toBeTruthy();
  expect(server.sent('DELETE /contacts/c-ana')).toHaveLength(1);

  await fireEvent.press(screen.getByText('Desfazer'));
  expect(await screen.findByText('"Ana Souza Lima" foi restaurado.')).toBeTruthy();
  expect(server.sent('POST /trash/CONTACT/c-ana/restore')).toHaveLength(1);
});

test('a recusa da exclusão mostra o motivo do servidor', async () => {
  const message =
    'Este contato está vinculado a 2 processos ativos. Encerre ou altere os processos antes de excluí-lo.';
  await openList({
    'DELETE /contacts/c-ana': new Refusal(409, 'CONTACT_HAS_MATTERS', message, { matters: 2 }),
  });
  await screen.findByText('Ana Souza Lima');
  await fireEvent(row(), 'accessibilityAction', { nativeEvent: { actionName: 'Excluir' } });
  expect(await screen.findByText(message)).toBeTruthy();
});

test('sem permissão no contato, não oferece editar nem excluir', async () => {
  await openList({ 'GET /contacts': page([{ ...listItem(ANA), canEdit: false, canDelete: false }]) });
  await screen.findByText('Ana Souza Lima');
  const menus = chooseFromMenus();
  await hold();
  expect(menus[0].options).toEqual([
    `Ligar para ${MOBILE}`,
    `Ligar para ${WHATSAPP}`,
    'WhatsApp',
    'Enviar e-mail',
  ]);
});

test('escritório só para consulta: nada de adicionar, editar ou excluir, e o WhatsApp abre direto', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await openList({}, { me: person({ tenant: { readOnly: true } }) });
  await screen.findByText('Ana Souza Lima');
  expect(screen.queryByRole('button', { name: 'Adicionar contato' })).toBeNull();
  const menus = chooseFromMenus(`WhatsApp para ${WHATSAPP}`, 'Enviar e-mail para ana.lima@exemplo.com.br');
  await hold();
  expect(menus[0].options).toEqual([
    `Ligar para ${MOBILE}`,
    `Ligar para ${WHATSAPP}`,
    `WhatsApp para ${MOBILE}`,
    `WhatsApp para ${WHATSAPP}`,
    'Enviar e-mail para ana.lima@exemplo.com.br',
    'Enviar e-mail para ana@arquitetura.exemplo.com.br',
  ]);
  expect(open).toHaveBeenCalledWith('https://wa.me/5511912345678');
  await hold();
  expect(open).toHaveBeenCalledWith('mailto:ana.lima@exemplo.com.br');
});

test('escritório sem contatos convida a cadastrar; com filtro, sugere conferir os filtros', async () => {
  await openList({ 'GET /contacts': page([], { totalAll: 0 }) });
  expect(await screen.findByText('Organize seus clientes e contatos')).toBeTruthy();
  expect(screen.queryByText('Filtrar')).toBeNull();
  await fireEvent.press(screen.getByText('Adicionar contato'));
  expect(screen).toHavePathname('/contatos/novo');
});

test('pesquisa sem resultado mantém os filtros à mão', async () => {
  await openList({ 'GET /contacts': page([], { totalAll: 2 }) });
  expect(await screen.findByText('Nenhum contato encontrado')).toBeTruthy();
  expect(screen.getByText('Filtrar')).toBeTruthy();
});

test('um telefone colado acha o contato, que a pesquisa do servidor não olha', async () => {
  await openList({
    'GET /contacts': ({ query }: { query: URLSearchParams }) =>
      query.has('q') ? page([]) : query.has('ids') ? page([listItem(ANA)]) : page([listItem(PADARIA)]),
    'GET /contacts/duplicates': [{ id: 'c-ana', name: 'Ana Souza Lima', matches: ['phone'] }],
  });
  await screen.findByText('Padaria Exemplo Ltda.');
  await fireEvent.changeText(screen.getByLabelText('Pesquisar contatos'), '+55 11 98765-4321');
  expect(await screen.findByText('Ana Souza Lima')).toBeTruthy();
  expect(server.sent('GET /contacts/duplicates')[0].query.get('phone')).toBe('11987654321');
  expect(server.sent('GET /contacts').at(-1)!.query.get('ids')).toBe('c-ana');
  expect(screen.getByText('1 contato')).toBeTruthy();
});

test('continua a lista no fim da rolagem, sem repetir quem já apareceu', async () => {
  const second = { ...listItem(PADARIA), id: 'c-2', name: 'Bruno Reis', nickname: null };
  await openList({
    'GET /contacts': ({ query }: { query: URLSearchParams }) =>
      query.get('cursor') === 'pagina-2'
        ? page([listItem(PADARIA), second], { total: 3 })
        : page([listItem(ANA), listItem(PADARIA)], { total: 3, nextCursor: 'pagina-2' }),
  });
  await screen.findByText('Ana Souza Lima');
  await fireEvent(screen.getByText('Ana Souza Lima'), 'endReached');
  expect(await screen.findByText('Bruno Reis')).toBeTruthy();
  expect(screen.getAllByText('Padaria Exemplo Ltda.')).toHaveLength(1);
});

test('sem conexão, oferece tentar de novo', async () => {
  await openList({
    'GET /contacts': () => {
      throw new TypeError('Network request failed');
    },
  });
  expect(await screen.findByText('Você está sem conexão', {}, { timeout: 8000 })).toBeTruthy();
  server.on({ 'GET /contacts': page([listItem(ANA)]) });
  await fireEvent.press(screen.getByText('Tentar novamente'));
  expect(await screen.findByText('Ana Souza Lima')).toBeTruthy();
}, 15_000);
