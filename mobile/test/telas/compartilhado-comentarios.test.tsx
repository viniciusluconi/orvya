import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { ActionSheetIOS, Alert, View } from 'react-native';
import { act, fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { comment, COMMENTS, MEMBERS } from '../dados/compartilhado';
import { Button } from '@/components/Button';
import { CommentsPanel } from '@/features/comentarios/CommentsPanel';
import { api } from '@/lib/api';
import { NetworkError } from '@/lib/errors';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

/** Processo com duas seções: só a aberta fica montada, como nas fichas. */
function Record() {
  const [open, setOpen] = useState(true);
  return (
    <View style={{ flex: 1 }}>
      <Button title="Trocar de seção" onPress={() => setOpen(!open)} />
      {open && <CommentsPanel entity="MATTER" id="p-1" />}
    </View>
  );
}
const ROUTES = { 'processo-de-teste': Record };

const open = (answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(
    '/processo-de-teste',
    ROUTES,
    { 'GET /comments': COMMENTS, 'GET /lookups/members': MEMBERS, ...answers },
    options,
  );

const field = () => screen.getByLabelText('Novo comentário');
/** Digita no campo com o cursor no fim, como o teclado do iPhone. */
async function type(text: string) {
  await fireEvent.changeText(field(), text);
  await fireEvent(field(), 'selectionChange', {
    nativeEvent: { selection: { start: text.length, end: text.length } },
  });
}

/** Escolhe um item do menu aberto pelo toque longo. */
const chooseFromMenu = (label: string) =>
  jest
    .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
    .mockImplementation((options, callback) => callback(options.options.indexOf(label)));
const answerAlert = (label: string) =>
  jest
    .spyOn(Alert, 'alert')
    .mockImplementation((_title, _message, buttons) =>
      buttons?.find((button) => button.text === label)?.onPress?.(),
    );

afterEach(() => jest.restoreAllMocks());

test('mostra autor, data e texto, do mais antigo ao mais novo', async () => {
  await open();
  expect(await screen.findByText('Cliente enviou os extratos.')).toBeTruthy();
  expect(screen.getByText(/Fecho a réplica amanhã/)).toBeTruthy();
  expect(screen.getByLabelText('Rafael Prado, 21/12/2026, 09:00. Cliente enviou os extratos.')).toBeTruthy();
  expect(server.sent('GET /comments')[0].query.toString()).toBe('entity=MATTER&id=p-1');
  expect(server.missing).toEqual([]);
});

test('sem comentários, convida a escrever', async () => {
  await open({ 'GET /comments': [] });
  expect(await screen.findByText('Nenhum comentário')).toBeTruthy();
  expect(screen.getByText('Converse com a equipe aqui. Digite @ para mencionar um colega.')).toBeTruthy();
});

test('registro que a pessoa não vê mais: explica e não deixa escrever', async () => {
  await open({ 'GET /comments': new Refusal(404, 'NOT_FOUND', 'Processo não encontrado.') });
  expect(await screen.findByText('Registro não encontrado')).toBeTruthy();
  expect(screen.queryByLabelText('Novo comentário')).toBeNull();
});

test('sem internet, avisa e carrega ao tentar de novo', async () => {
  await open({
    'GET /comments': () => {
      throw new TypeError('Network request failed');
    },
  });
  expect(await screen.findByText('Você está sem conexão', {}, { timeout: 8000 })).toBeTruthy();
  server.on({ 'GET /comments': COMMENTS });
  await fireEvent.press(screen.getByText('Tentar novamente'));
  expect(await screen.findByText('Cliente enviou os extratos.')).toBeTruthy();
}, 15_000);

test('menciona um colega e envia o texto com quem deve ser avisado', async () => {
  await open({
    'POST /comments': ({ body }: { body: { text: string } }) =>
      comment({ id: 'k-3', text: body.text, authorName: 'Carla Mendes', canDelete: true }),
  });
  await screen.findByText('Cliente enviou os extratos.');
  await type('Oi @rafa');
  // Quem saiu do escritório e a própria pessoa não aparecem.
  expect(screen.queryByLabelText('Mencionar Rafaela Nunes')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Mencionar Rafael Prado'));
  expect(field().props.value).toBe('Oi @Rafael Prado ');
  expect(screen.queryByLabelText('Mencionar Rafael Prado')).toBeNull();
  await type('Oi @Rafael Prado veja o laudo ');
  server.on({
    'GET /comments': [...COMMENTS, comment({ id: 'k-3', text: 'Oi @Rafael Prado veja o laudo' })],
  });
  await fireEvent.press(screen.getByLabelText('Comentar'));
  expect(await screen.findByText('Oi @Rafael Prado veja o laudo')).toBeTruthy();
  expect(server.sent('POST /comments').map((request) => request.body)).toEqual([
    { entity: 'MATTER', id: 'p-1', text: 'Oi @Rafael Prado veja o laudo', mentions: ['u-rafael'] },
  ]);
  expect(field().props.value).toBe('');
});

test('o botão "@" abre a barra de pessoas, sem a própria pessoa', async () => {
  await open();
  await screen.findByText('Cliente enviou os extratos.');
  await type('Oi');
  await fireEvent.press(screen.getByLabelText('Mencionar um colega'));
  expect(field().props.value).toBe('Oi @');
  expect(await screen.findByLabelText('Mencionar Júlia Prates')).toBeTruthy();
  expect(screen.queryByLabelText('Mencionar Carla Mendes')).toBeNull();
  await type('Oi @zzz');
  expect(screen.getByText('Nenhuma pessoa encontrada.')).toBeTruthy();
});

test('envio recusado: mostra o motivo e guarda o texto', async () => {
  await open({
    'POST /comments': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'text', message: 'Máximo de 5000 caracteres' }],
    }),
  });
  await screen.findByText('Cliente enviou os extratos.');
  await type('Combinado');
  await fireEvent.press(screen.getByLabelText('Comentar'));
  expect(await screen.findByText('Máximo de 5000 caracteres')).toBeTruthy();
  expect(field().props.value).toBe('Combinado');
});

test('sem resposta a tempo, o comentário que entrou aparece na lista, e o aviso não manda repetir', async () => {
  await open();
  await screen.findByText('Cliente enviou os extratos.');
  await type('Combinado');
  server.on({ 'GET /comments': [...COMMENTS, comment({ id: 'k-3', text: 'Combinado' })] });
  jest.spyOn(api, 'post').mockRejectedValueOnce(new NetworkError(true));
  await fireEvent.press(screen.getByLabelText('Comentar'));
  expect(
    await screen.findByText(
      'Não foi possível confirmar se foi salvo. Confira a lista antes de tentar de novo.',
    ),
  ).toBeTruthy();
  expect(await screen.findByLabelText(/ Combinado$/)).toBeTruthy();
  expect(field().props.value).toBe('Combinado');
});

test('o texto não enviado continua no campo ao voltar para a seção', async () => {
  await open();
  await screen.findByText('Cliente enviou os extratos.');
  await type('Falta conferir o laudo');
  await fireEvent.press(screen.getByText('Trocar de seção'));
  expect(screen.queryByLabelText('Novo comentário')).toBeNull();
  await fireEvent.press(screen.getByText('Trocar de seção'));
  expect(field().props.value).toBe('Falta conferir o laudo');
});

test('puxar além do comentário mais antigo atualiza a conversa', async () => {
  await open();
  const oldest = await screen.findByText('Cliente enviou os extratos.');
  const release = (y: number) =>
    fireEvent(oldest, 'scrollEndDrag', {
      nativeEvent: {
        contentOffset: { x: 0, y },
        contentSize: { width: 393, height: 900 },
        layoutMeasurement: { width: 393, height: 600 },
      },
    });
  await release(320);
  expect(server.sent('GET /comments')).toHaveLength(1);
  server.on({ 'GET /comments': [...COMMENTS, comment({ id: 'k-3', text: 'Laudo anexado.' })] });
  await release(390);
  expect(await screen.findByText('Laudo anexado.')).toBeTruthy();
});

test('o VoiceOver copia e exclui pelas ações do comentário', async () => {
  await open({ 'DELETE /comments/k-2': undefined });
  const card = await screen.findByLabelText(/^Carla Mendes, 21\/12\/2026/);
  expect(card.props.accessibilityActions).toEqual([
    { name: 'copy', label: 'Copiar' },
    { name: 'delete', label: 'Excluir' },
  ]);
  answerAlert('Excluir');
  await fireEvent(card, 'accessibilityAction', { nativeEvent: { actionName: 'delete' } });
  await waitFor(() => expect(server.sent('DELETE /comments/k-2')).toHaveLength(1));
  expect(screen.getByLabelText(/^Rafael Prado, 21/).props.accessibilityActions).toHaveLength(1);
});

test('texto acima do limite não entra no campo', async () => {
  await open();
  await screen.findByText('Cliente enviou os extratos.');
  await type('Combinado');
  await fireEvent.changeText(field(), 'a'.repeat(5001));
  expect(screen.getByText('O comentário deve ter no máximo 5000 caracteres.')).toBeTruthy();
  expect(field().props.value).toBe('Combinado');
});

test('toques repetidos em "Comentar" enviam uma vez só', async () => {
  let finish: (value: unknown) => void = () => undefined;
  await open({ 'POST /comments': () => new Promise((resolve) => (finish = resolve)) });
  await screen.findByText('Cliente enviou os extratos.');
  await type('Combinado');
  await fireEvent.press(screen.getByLabelText('Comentar'));
  await fireEvent.press(screen.getByLabelText('Comentar'));
  expect(screen.getByLabelText('Comentar')).toBeBusy();
  await act(async () => finish(comment({ id: 'k-3', text: 'Combinado' })));
  await waitFor(() => expect(field().props.value).toBe(''));
  expect(server.sent('POST /comments')).toHaveLength(1);
});

test('o toque longo copia o texto', async () => {
  await open();
  const menu = chooseFromMenu('Copiar');
  await fireEvent(await screen.findByText('Cliente enviou os extratos.'), 'longPress');
  expect(menu.mock.lastCall?.[0].options).toEqual(['Copiar', 'Cancelar']);
  await waitFor(() => expect(Clipboard.setStringAsync).toHaveBeenCalledWith('Cliente enviou os extratos.'));
});

test('exclui depois de confirmar', async () => {
  await open({ 'DELETE /comments/k-2': undefined });
  await screen.findByText('Cliente enviou os extratos.');
  chooseFromMenu('Excluir');
  const alert = answerAlert('Excluir');
  server.on({ 'GET /comments': [COMMENTS[0]] });
  await fireEvent(screen.getByText(/Fecho a réplica/), 'longPress');
  expect(await screen.findByText('Comentário excluído.')).toBeTruthy();
  expect(alert).toHaveBeenCalledWith(
    'Excluir comentário',
    'Excluir este comentário? Não é possível desfazer.',
    expect.anything(),
    expect.anything(),
  );
  await waitFor(() => expect(screen.queryByText(/Fecho a réplica/)).toBeNull());
  expect(server.sent('DELETE /comments/k-2')).toHaveLength(1);
});

test('escritório só para consulta: lê e copia, sem escrever nem excluir', async () => {
  await open({}, { me: person({ tenant: { readOnly: true } }) });
  await screen.findByText('Cliente enviou os extratos.');
  expect(screen.queryByLabelText('Novo comentário')).toBeNull();
  const menu = chooseFromMenu('Cancelar');
  await fireEvent(screen.getByText(/Fecho a réplica/), 'longPress');
  expect(menu.mock.lastCall?.[0].options).toEqual(['Copiar', 'Cancelar']);
});
