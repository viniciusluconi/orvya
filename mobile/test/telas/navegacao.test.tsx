import { renderRouter } from 'expo-router/testing-library';
import * as AppRoot from '@/app/_layout';
import OpeningScreen from '@/app/index';
import SignInScreen from '@/app/entrar';
import * as AppStack from '@/app/(app)/_layout';
import * as AppTabs from '@/app/(app)/(abas)/_layout';
import MoreScreen from '@/app/(app)/(abas)/mais';
import { secureStore } from '@/lib/secure-store';
import { storage } from '@/lib/storage';
import { fireEvent, ME, person, screen, server, testRouter, waitFor } from '../telas';

jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: () => undefined }) }));
jest.mock('@/features/notificacoes/AppBackground', () => ({ AppBackground: () => null }));

const Blank = () => null;

/** O app com a raiz, a pilha e as abas de verdade, e as telas das abas em branco. */
async function openTabs(received: number, me = ME) {
  server.on({
    'GET /auth/me': me,
    'GET /public/settings': { googleLoginEnabled: false },
    'GET /alerts/counts': { unread: 0 },
    'GET /publications/counts': { RECEIVED: received },
    'GET /captain/status': { available: false },
  });
  storage.set('instalado', true);
  await secureStore.set('sessao', 'sessao-ficticia-para-os-testes-123');
  await renderRouter(
    {
      _layout: AppRoot as never,
      index: OpeningScreen,
      entrar: SignInScreen,
      'acesso-restrito': Blank,
      'recuperar-senha': Blank,
      '(app)/_layout': AppStack as never,
      '(app)/(abas)/_layout': AppTabs as never,
      '(app)/(abas)/agenda': Blank,
      '(app)/(abas)/inicio': Blank,
      '(app)/(abas)/mais': MoreScreen,
      '(app)/(abas)/processos': Blank,
      '(app)/(abas)/publicacoes': Blank,
      '(app)/(cheia)/prazos': Blank,
      '(app)/contatos/(folha)/novo': Blank,
      '(app)/processos/[id]': Blank,
    },
    { initialUrl: '/' },
  );
  await waitFor(() => expect(screen).toHavePathname('/inicio'));
}

test('o app abre no Início, e as abas têm nome e posição em português', async () => {
  await openTabs(12);
  expect(await screen.findByLabelText('Publicações, 12 a tratar, aba 4 de 5')).toBeTruthy();
  expect(screen.getByText('12')).toBeTruthy();
  for (const name of ['Início, aba 1 de 5', 'Agenda, aba 2 de 5', 'Processos, aba 3 de 5'])
    expect(screen.getByLabelText(name)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Mais, aba 5 de 5'));
  expect(screen).toHavePathname('/mais');
  expect(server.missing).toEqual([]);
});

test('sem publicações no plano, a aba some e nada é pedido ao servidor', async () => {
  await openTabs(12, person({ features: { ...ME.features, publications: false } }));
  expect(await screen.findByLabelText('Mais, aba 4 de 4')).toBeTruthy();
  expect(screen.queryByText('Publicações')).toBeNull();
  expect(server.sent('GET /publications/counts')).toEqual([]);
});

test('por cima de uma folha ou da tela inteira, a tela comum ganha o botão Fechar', async () => {
  await openTabs(0);
  await testRouter.push('/processos/p1');
  expect(screen.queryByText('Fechar')).toBeNull();
  for (const modal of ['/contatos/novo', '/prazos'] as const) {
    await testRouter.dismissAll();
    await testRouter.push(modal);
    expect(screen.queryByText('Fechar')).toBeNull();
    await testRouter.push('/processos/p1');
    await fireEvent.press(await screen.findByText('Fechar'));
    expect(screen).toHavePathname(modal);
  }
});
