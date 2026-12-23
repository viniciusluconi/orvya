import { View } from 'react-native';
import { NOTICE_DEFAULTS, type PlatformNotice as Notice } from '@orvya/shared';
import { PlatformNotice } from '@/features/notificacoes/PlatformNotice';
import { act, fireEvent, openScreen, Refusal, screen, server, waitFor } from '../telas';

const notice = (changes: Partial<Notice> = {}): Notice => ({
  ...NOTICE_DEFAULTS,
  id: 'aviso-1',
  text: 'Manutenção programada para sábado, das 2h às 4h.',
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  createdAt: '2026-12-20T12:00:00.000Z',
  updatedAt: '2026-12-20T12:00:00.000Z',
  ...changes,
});

const Home = () => (
  <View testID="inicio">
    <PlatformNotice />
  </View>
);
const open = (notices: Notice[], answers: Parameters<typeof openScreen>[2] = {}) =>
  openScreen('/inicio', { inicio: Home }, { 'GET /notices': notices, ...answers }, { others: ['agenda'] });
const TEXT = /^Manutenção programada/;

test('sem aviso, não ocupa espaço', async () => {
  await open([]);
  await waitFor(() => expect(server.sent('GET /notices')).toHaveLength(1));
  expect(screen.getByTestId('inicio')).toBeEmptyElement();
});

test('mostra o aviso em vigor e o tira da tela quando a pessoa fecha', async () => {
  await open([notice({ id: 'vencido', expiresAt: '2020-01-01T00:00:00.000Z' }), notice()], {
    'POST /notices/aviso-1/dismiss': () => void server.on({ 'GET /notices': [] }),
  });
  expect(
    await screen.findByLabelText('Aviso do Orvya: Manutenção programada para sábado, das 2h às 4h.'),
  ).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Fechar aviso' }));
  await waitFor(() => expect(screen.getByTestId('inicio')).toBeEmptyElement());
  expect(server.sent('POST /notices/aviso-1/dismiss')).toHaveLength(1);
  expect(server.missing).toEqual([]);
});

test('a recusa mantém o aviso e diz o motivo', async () => {
  await open([notice()], { 'POST /notices/aviso-1/dismiss': new Refusal(503, 'ERRO', 'Tente mais tarde.') });
  await fireEvent.press(await screen.findByRole('button', { name: 'Fechar aviso' }));
  expect(await screen.findByText('Tente mais tarde.')).toBeTruthy();
  expect(screen.getByText(TEXT)).toBeTruthy();
});

test('o que não pode ser fechado não tem o botão', async () => {
  await open([notice({ dismissible: false })]);
  await screen.findByText(TEXT);
  expect(screen.queryByRole('button')).toBeNull();
});

test('o botão só aparece quando leva a uma tela do app', async () => {
  const { unmount } = await open([
    notice({ hasButton: true, buttonText: 'Ver agenda', buttonUrl: 'https://app.orvya.net/app/calendar' }),
  ]);
  await fireEvent.press(await screen.findByRole('button', { name: 'Ver agenda' }));
  expect(screen).toHavePathname('/agenda');
  await unmount();
  await open([
    notice({ hasButton: true, buttonText: 'Conhecer', buttonUrl: 'https://exemplo.com.br/novidades' }),
  ]);
  await screen.findByText(TEXT);
  expect(screen.queryByText('Conhecer')).toBeNull();
});

test('o toque abre o texto inteiro', async () => {
  await open([notice()]);
  const text = await screen.findByText(TEXT);
  expect(text).toHaveProp('numberOfLines', 2);
  await fireEvent.press(text);
  expect(screen.getByText(TEXT)).not.toHaveProp('numberOfLines');
});

test('confere de cinco em cinco minutos e some quando vence com a tela parada', async () => {
  await open([notice({ expiresAt: new Date(Date.now() + 7 * 60_000).toISOString() })]);
  await screen.findByText(TEXT);
  await act(async () => jest.advanceTimersByTimeAsync(5 * 60_000 + 1_000));
  expect(server.sent('GET /notices')).toHaveLength(2);
  expect(screen.getByText(TEXT)).toBeTruthy();
  await act(async () => jest.advanceTimersByTimeAsync(3 * 60_000));
  expect(screen.queryByText(TEXT)).toBeNull();
});
