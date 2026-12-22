import { fireEvent, openScreen, person, screen, server } from '../telas';
import MoreScreen from '@/app/(app)/(abas)/mais';

test('mostra só as áreas liberadas para a pessoa', async () => {
  await openScreen(
    '/mais',
    { mais: MoreScreen },
    {},
    {
      me: person({
        membership: {
          profile: 'SUPERVISED_LAWYER',
          isAdmin: false,
          canAccessFinancial: false,
          canAccessHonoraries: false,
        } as never,
      }),
      others: ['contatos', 'perfil'],
    },
  );
  expect(await screen.findByText('Contatos')).toBeTruthy();
  expect(screen.queryByText('Configurações')).toBeNull();
  await fireEvent.press(screen.getByText('Contatos'));
  expect(screen).toHavePathname('/contatos');
  expect(server.missing).toEqual([]);
});
