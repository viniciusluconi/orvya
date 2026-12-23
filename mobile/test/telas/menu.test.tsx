import { fireEvent, openScreen, person, screen, server } from '../telas';
import { SideMenu } from '@/features/menu/SideMenu';

test('mostra só as áreas liberadas para a pessoa', async () => {
  await openScreen(
    '/menu',
    { menu: SideMenu },
    { 'GET /publications/counts': { RECEIVED: 0 } },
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
