import { fireEvent, openScreen, screen } from '../telas';
import { ScreenError } from '@/components/ScreenError';
import NotFoundScreen from '@/app/+not-found';

test('uma tela que falha mostra a saída e deixa tentar de novo', async () => {
  const retry = jest.fn(async () => undefined);
  await openScreen(
    '/falha',
    { falha: () => <ScreenError error={new Error('detalhe técnico')} retry={retry} /> },
    {},
    { others: ['agenda'] },
  );
  expect(await screen.findByText('Algo deu errado nesta tela')).toBeTruthy();
  expect(screen.queryByText(/detalhe técnico/)).toBeNull();
  await fireEvent.press(screen.getByText('Tentar novamente'));
  expect(retry).toHaveBeenCalled();
  await fireEvent.press(screen.getByText('Ir para a Agenda'));
  expect(screen).toHavePathname('/agenda');
});

test('endereço desconhecido leva de volta ao começo, que é a Agenda', async () => {
  await openScreen('/nao/existe', { '+not-found': NotFoundScreen }, {}, { others: ['agenda'] });
  expect(await screen.findByText('Página não encontrada')).toBeTruthy();
  await fireEvent.press(screen.getByText('Voltar ao começo'));
  expect(screen).toHavePathname('/agenda');
});
