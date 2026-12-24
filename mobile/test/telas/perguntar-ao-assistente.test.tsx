import { useMatterMenus } from '@/features/processos/useMatterMenus';
import type { MatterDetail } from '@/features/processos/types';
import { Text } from '@/components/Text';
import { openScreen, screen } from '../telas';

const LIGADO = {
  available: true,
  ready: true,
  canUse: true,
  features: { copilot: true, matters: true },
};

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
