import MoreScreen from '@/app/(app)/(abas)/mais';
import { useMatterMenus } from '@/features/processos/useMatterMenus';
import type { MatterDetail } from '@/features/processos/types';
import { Text } from '@/components/Text';
import { fireEvent, openScreen, screen, waitFor } from '../telas';

const LIGADO = {
  available: true,
  ready: true,
  canUse: true,
  features: { copilot: true, matters: true },
};

test('em Mais, o Assistente some quando o escritório não o tem', async () => {
  await openScreen('/mais', { mais: MoreScreen }, { 'GET /captain/status': { available: false } });
  expect(await screen.findByText('Contatos')).toBeTruthy();
  await waitFor(() => expect(screen.queryByText('Assistente')).toBeNull());
});

test('em Mais, o Assistente aparece quando o escritório o tem', async () => {
  await openScreen(
    '/mais',
    { mais: MoreScreen },
    { 'GET /captain/status': LIGADO },
    { others: ['assistente'] },
  );
  await fireEvent.press(await screen.findByText('Assistente'));
  expect(screen).toHavePathname('/assistente');
});

test.each([
  [false, true],
  [true, false],
])(
  'no menu do processo, com segredo de justiça %s, perguntar ao Assistente aparece: %s',
  async (secrecy, shown) => {
    const matter = {
      id: 'm1',
      title: 'Marina Prates x Construtora Horizonte',
      judicialSecrecy: secrecy,
      permissions: { canEdit: true, canDelete: true },
      parties: [],
      tagIds: [],
    } as unknown as MatterDetail;
    const Menu = () => (
      <Text>
        {useMatterMenus(matter, () => undefined)
          .more.map(({ label }) => label)
          .join('|')}
      </Text>
    );
    await openScreen(
      '/menu',
      { menu: Menu },
      { 'GET /captain/status': LIGADO, 'GET /follows': { following: false } },
    );
    await screen.findByText(/Histórico de alterações/);
    if (shown) expect(await screen.findByText(/Perguntar ao Assistente/)).toBeTruthy();
    else expect(screen.queryByText(/Perguntar ao Assistente/)).toBeNull();
  },
);
