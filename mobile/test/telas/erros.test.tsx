import { fireEvent, openScreen, screen } from '../telas';
import { ScreenError } from '@/components/ScreenError';
import NotFoundScreen from '@/app/+not-found';

test('uma tela que falha mostra a saída e deixa tentar de novo', async () => {
  const retry = jest.fn(async () => undefined);
  await openScreen(
    '/falha',
    { falha: () => <ScreenError error={new Error('detalhe técnico')} retry={retry} /> },
    {},
    { others: ['inicio'] },
  );
  expect(await screen.findByText('Algo deu errado nesta tela')).toBeTruthy();
  expect(screen.queryByText(/detalhe técnico/)).toBeNull();
  await fireEvent.press(screen.getByText('Tentar novamente'));
  expect(retry).toHaveBeenCalled();
  await fireEvent.press(screen.getByText('Ir para o Início'));
  expect(screen).toHavePathname('/inicio');
});

test('endereço desconhecido leva ao início', async () => {
  await openScreen('/nao/existe', { '+not-found': NotFoundScreen }, {}, { others: ['inicio'] });
  expect(await screen.findByText('Página não encontrada')).toBeTruthy();
  await fireEvent.press(screen.getByText('Ir para o Início'));
  expect(screen).toHavePathname('/inicio');
});
