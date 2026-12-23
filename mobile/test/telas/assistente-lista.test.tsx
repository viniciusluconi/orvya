import { Alert } from 'react-native';
import { answer, ASKED, chat, conversation, openAssistant, openSaved, press } from '../dados/assistente';
import { chooseFromMenus } from '../dados/processos';
import { fireEvent, person, Refusal, screen, server, waitFor } from '../telas';
import type { Chat } from '@/features/assistente/types';

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const TODAY = chat({ id: 'c1', title: 'Prazos da semana', lastMessageAt: ago(0) });
const YESTERDAY = chat({ id: 'c2', title: 'Contrato de honorários', lastMessageAt: ago(1) });
const PINNED = chat({ id: 'c3', title: 'Modelo de acordo', pinned: true, lastMessageAt: ago(90) });

const open = (chats: unknown = [PINNED, TODAY, YESTERDAY], answers = {}, options = {}) =>
  openAssistant(
    '/assistente/conversas',
    {
      'GET /captain/chats': chats,
      'GET /captain/chats/:id': (_: unknown, [id]: string[]) => conversation([ASKED], { id }),
      ...answers,
    },
    options,
  );

const LIST = 'GET /captain/chats';
/** Responde à pergunta de exclusão do sistema. */
const answerAlert = (button: string) =>
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
    buttons?.find(({ text }) => text === button)?.onPress?.();
  });

afterEach(() => jest.restoreAllMocks());

describe('lista de conversas', () => {
  test('agrupa por época, com as fixadas primeiro, e abre a conversa', async () => {
    await open();
    expect(await screen.findByText('Fixadas')).toBeTruthy();
    expect(screen.getByText('Hoje')).toBeTruthy();
    // O título do grupo e a data da linha.
    expect(screen.getAllByText('Ontem')).toHaveLength(2);
    expect(screen.getByLabelText(/^Modelo de acordo, fixada, /)).toBeTruthy();
    await fireEvent.press(screen.getByText('Contrato de honorários'));
    expect(screen).toHavePathname('/assistente/c2');
    expect(await screen.findByText('Quais prazos vencem?')).toBeTruthy();
    expect(server.missing).toEqual([]);
  });

  test('pesquisa no nome e no texto das mensagens', async () => {
    await open((request: { query: URLSearchParams }) =>
      request.query.get('q') === 'acordo' ? [PINNED] : [],
    );
    expect(await screen.findByText('Nenhuma conversa ainda')).toBeTruthy();
    expect(screen.getByText('Suas conversas com o Assistente aparecem aqui. Só você as vê.')).toBeTruthy();
    const search = screen.getByLabelText('Pesquise no seu histórico');
    await fireEvent.changeText(search, 'acordo');
    expect(await screen.findByText('Modelo de acordo')).toBeTruthy();
    expect(server.sent(LIST).at(-1)!.query.get('q')).toBe('acordo');
    await fireEvent.changeText(search, 'xis');
    expect(await screen.findByText('Nenhuma conversa com “xis”.')).toBeTruthy();
  });

  test('voltar para a conversa de onde a pessoa veio não abre outra por cima', async () => {
    await openSaved([ASKED, answer('Dois.')]);
    await screen.findByText('Dois.');
    chooseFromMenus('Conversas');
    await press('Opções da conversa');
    expect(screen).toHavePathname('/assistente/conversas');
    expect(screen).toHaveSearchParams({ atual: 'c1' });
    await fireEvent.press(await screen.findByLabelText(/^Prazos da semana, .*conversa aberta$/));
    expect(screen).toHavePathname('/assistente/c1');
    expect(screen.getAllByText('Dois.')).toHaveLength(1);
  });

  test('da conversa aberta pela lista, "Conversas" volta para a mesma lista', async () => {
    await open();
    await fireEvent.press(await screen.findByText('Contrato de honorários'));
    await screen.findByText('Quais prazos vencem?');
    chooseFromMenus('Conversas');
    await press('Opções da conversa');
    expect(screen).toHavePathname('/assistente/conversas');
    expect(screen.getAllByTestId('conversas', { includeHiddenElements: true })).toHaveLength(1);
  });

  test('"Nova conversa" volta para a que ainda está em branco', async () => {
    await openAssistant();
    await press('Conversas');
    await press('Nova conversa');
    expect(screen).toHavePathname('/assistente/nova');
    expect(await screen.findAllByLabelText('Mensagem para o Assistente')).toHaveLength(1);
  });

  test('fixa pelo menu e desfaz quando o servidor recusa', async () => {
    const menus = chooseFromMenus('Fixar', 'Desafixar');
    let chats = [TODAY];
    await open(() => chats, {
      'PATCH /captain/chats/c1': (request: { body: Partial<Chat> }) => {
        if (request.body.pinned === false) return new Refusal(503, 'RATE_LIMIT_UNAVAILABLE', 'Indisponível.');
        chats = [{ ...TODAY, pinned: true }];
        return chats[0];
      },
    });
    await press('Mais ações de Prazos da semana');
    expect(menus[0]).toEqual(['Abrir', 'Fixar', 'Renomear', 'Excluir']);
    expect(await screen.findByText('Fixadas')).toBeTruthy();
    expect(server.sent('PATCH /captain/chats/c1')[0].body).toEqual({ pinned: true });
    await press('Mais ações de Prazos da semana');
    expect(await screen.findByLabelText('Fechar aviso')).toBeTruthy();
    expect(screen.getByText('Fixadas')).toBeTruthy();
  });

  test('renomeia; vazio ou igual não muda nada', async () => {
    chooseFromMenus('Renomear', 'Renomear', 'Renomear');
    await open([TODAY], {
      'PATCH /captain/chats/c1': (request: { body: Partial<Chat> }) => ({ ...TODAY, ...request.body }),
    });
    for (const [name, requests] of [
      ['   ', 0],
      ['Prazos da semana', 0],
      ['Prazos de dezembro', 1],
    ] as const) {
      await press('Mais ações de Prazos da semana');
      await fireEvent.changeText(await screen.findByLabelText('Nome da conversa'), name);
      await fireEvent.press(screen.getByText('Salvar'));
      await waitFor(() => expect(server.sent('PATCH /captain/chats/c1')).toHaveLength(requests));
      await waitFor(() => expect(screen.queryByLabelText('Nome da conversa')).toBeNull());
    }
    expect(server.sent('PATCH /captain/chats/c1')[0].body).toEqual({ title: 'Prazos de dezembro' });
  });

  test('exclui só depois de confirmar', async () => {
    chooseFromMenus('Excluir', 'Excluir');
    let chats = [TODAY, YESTERDAY];
    await open(() => chats, {
      'DELETE /captain/chats/c1': () => {
        chats = [YESTERDAY];
        return undefined;
      },
    });
    const alert = answerAlert('Cancelar');
    await press('Mais ações de Prazos da semana');
    expect(alert.mock.calls[0][0]).toBe('Excluir conversa?');
    expect(server.sent('DELETE /captain/chats/c1')).toHaveLength(0);
    alert.mockRestore();
    answerAlert('Excluir');
    await press('Mais ações de Prazos da semana');
    expect(await screen.findByText('Conversa excluída.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Prazos da semana')).toBeNull());
    expect(screen.getByText('Contrato de honorários')).toBeTruthy();
  });

  test('sem conexão, oferece tentar de novo', async () => {
    let fails = true;
    await open(() => (fails ? new Refusal(500, 'INTERNAL', 'Tente mais tarde.') : [TODAY]));
    await screen.findByText('Tentar novamente', {}, { timeout: 8000 });
    fails = false;
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await screen.findByText('Prazos da semana')).toBeTruthy();
  }, 15_000);

  test('escritório só para consulta: lê as conversas, sem mudar nada', async () => {
    const menus = chooseFromMenus('Abrir');
    await open([TODAY], {}, { me: person({ tenant: { readOnly: true } }) });
    await press('Mais ações de Prazos da semana');
    expect(menus[0]).toEqual(['Abrir']);
    expect(screen).toHavePathname('/assistente/c1');
    expect(screen.queryByLabelText('Nova conversa')).toBeNull();
  });

  test('no limite da busca, avisa que há mais conversas do que aparecem', async () => {
    const many = Array.from({ length: 200 }, (_, n) =>
      chat({ id: `x${n}`, title: `Conversa ${n}`, lastMessageAt: ago(0) }),
    );
    await open(many);
    expect(
      await screen.findByText('Mostrando as 200 conversas mais recentes. Use a busca para achar as outras.'),
    ).toBeTruthy();
  });
});
