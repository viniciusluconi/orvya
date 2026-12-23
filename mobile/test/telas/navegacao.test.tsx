import { renderRouter } from 'expo-router/testing-library';
import { useState } from 'react';
import { Text } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import * as AppRoot from '@/app/_layout';
import OpeningScreen from '@/app/index';
import SignInScreen from '@/app/entrar';
import * as AppStack from '@/app/(app)/_layout';
import * as AppTabs from '@/app/(app)/(abas)/_layout';
import { TabHeader } from '@/components/Screen';
import { useHiddenTabBar } from '@/components/TabBar';
import { AssistantTab } from '@/features/assistente/AssistantScreen';
import { api } from '@/lib/api';
import { secureStore } from '@/lib/secure-store';
import { storage } from '@/lib/storage';
import { CONFIG, messageBox, status, type } from '../dados/assistente';
import { act, fireEvent, ME, person, Refusal, screen, server, testRouter, waitFor } from '../telas';

jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: () => undefined }) }));
jest.mock('@/features/notificacoes/AppBackground', () => ({ AppBackground: () => null }));

const Blank = () => null;

/** Aba que troca a barra de abas pela própria enquanto a pessoa escolhe vários itens. */
function Publications() {
  const [selecting, setSelecting] = useState(false);
  useHiddenTabBar(selecting);
  return <Text onPress={() => setSelecting(!selecting)}>{selecting ? 'Cancelar' : 'Selecionar'}</Text>;
}

/** O cabeçalho de verdade, com o botão do menu. */
const Home = () => <TabHeader title="Boa noite, Carla" />;

/** Aba que guarda uma escolha da pessoa, como os filtros da Agenda. */
function Agenda() {
  const [filter, setFilter] = useState('todos');
  return <Text onPress={() => setFilter('Carla')}>{`Responsável: ${filter}`}</Text>;
}

/** A barra mede a própria largura para posicionar a marca da aba. */
const showBar = async () =>
  fireEvent(await screen.findByLabelText(/^Início, aba/), 'layout', {
    nativeEvent: { layout: { width: 360, height: 62, x: 0, y: 0 } },
  });

/** Arrasta a tela a partir da borda, até `x`, e solta com essa velocidade. */
const drag = (x: number, velocityX: number) =>
  act(async () =>
    fireGestureHandler(getByGestureTestId('menu-lateral') as never, [
      { state: State.BEGAN, translationX: 0 },
      { state: State.ACTIVE, translationX: 20 },
      { state: State.ACTIVE, translationX: x },
      { state: State.END, translationX: x, velocityX },
    ]),
  );

/** O app com a raiz, a pilha e as abas de verdade, e as telas das abas em branco. */
async function openTabs(received: number, me = ME, answers: Record<string, unknown> = {}) {
  server.on({
    'GET /auth/me': me,
    'GET /public/settings': { googleLoginEnabled: false },
    'GET /alerts/counts': { unread: 0 },
    'GET /publications/counts': { RECEIVED: received },
    'GET /captain/status': { available: false },
    ...answers,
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
      '(app)/(abas)/agenda': Agenda,
      '(app)/(abas)/inicio': Home,
      '(app)/(abas)/processos': Blank,
      '(app)/(abas)/publicacoes': Publications,
      '(app)/(abas)/assistente': AssistantTab,
      '(app)/assistente/conversas': Blank,
      '(app)/(cheia)/prazos': Blank,
      '(app)/contatos/index': Blank,
      '(app)/contatos/(folha)/novo': Blank,
      '(app)/processos/[id]': Blank,
    },
    { initialUrl: '/' },
  );
  await waitFor(() => expect(screen).toHavePathname('/inicio'));
}

test('o app abre no Início, e as abas têm nome e posição em português', async () => {
  await openTabs(12);
  await showBar();
  expect(await screen.findByLabelText('Publicações, 12 a tratar, aba 4 de 4')).toBeTruthy();
  expect(screen.getByText('12')).toBeTruthy();
  for (const name of ['Início, aba 1 de 4', 'Processos, aba 3 de 4'])
    expect(screen.getByLabelText(name)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Agenda, aba 2 de 4'));
  expect(screen).toHavePathname('/agenda');
  expect(server.missing).toEqual([]);
});

test('a barra de abas dá lugar à barra da seleção e volta depois', async () => {
  await openTabs(0);
  await testRouter.push('/publicacoes');
  expect(await screen.findByLabelText('Início, aba 1 de 4')).toBeTruthy();
  await fireEvent.press(screen.getByText('Selecionar'));
  expect(screen.queryByLabelText('Início, aba 1 de 4')).toBeNull();
  await fireEvent.press(screen.getByText('Cancelar'));
  expect(screen.getByLabelText('Início, aba 1 de 4')).toBeTruthy();
});

test('sem publicações no plano, a aba some e nada é pedido ao servidor', async () => {
  await openTabs(12, person({ features: { ...ME.features, publications: false } }));
  expect(await screen.findByLabelText('Processos, aba 3 de 3')).toBeTruthy();
  expect(screen.queryByText('Publicações')).toBeNull();
  expect(server.sent('GET /publications/counts')).toEqual([]);
});

describe('Assistente na barra', () => {
  const HAS_IT = { 'GET /captain/status': status(), 'GET /captain/chat/config': CONFIG };

  test('vem por último, com a conversa na própria aba', async () => {
    await openTabs(0, ME, HAS_IT);
    await showBar();
    await fireEvent.press(await screen.findByLabelText('Assistente, aba 5 de 5'));
    expect(screen).toHavePathname('/assistente');
    await type('Quais prazos vencem?');
    // O texto continua lá depois de passar por outra aba.
    await fireEvent.press(screen.getByLabelText('Agenda, aba 2 de 5'));
    await fireEvent.press(screen.getByLabelText('Assistente, aba 5 de 5'));
    expect(messageBox().props.value).toBe('Quais prazos vencem?');
    await fireEvent.press(screen.getByLabelText('Conversas'));
    expect(screen).toHavePathname('/assistente/conversas');
    expect(server.missing).toEqual([]);
  });

  test('até o servidor responder, vale a última resposta para este escritório', async () => {
    storage.set('assistente-do-escritorio', ME.tenant!.id);
    await openTabs(0, ME, { 'GET /captain/status': () => new Promise(() => undefined) });
    await showBar();
    expect(screen.getByLabelText('Assistente, aba 5 de 5')).toBeTruthy();
  });
});

describe('menu lateral', () => {
  test('repete as abas da barra, marca a atual e troca de aba', async () => {
    await openTabs(12);
    await fireEvent.press(await screen.findByLabelText('Abrir o menu'));
    expect(await screen.findByLabelText('Início')).toBeSelected();
    for (const name of ['Agenda', 'Processos', 'Publicações, 12 a tratar'])
      expect(screen.getByLabelText(name)).not.toBeSelected();
    await fireEvent.press(screen.getByLabelText('Agenda'));
    expect(screen).toHavePathname('/agenda');
    await waitFor(() => expect(screen.queryByText('Contatos')).toBeNull());
  });

  test('abre pelo botão, tira a tela do alcance do VoiceOver e fecha tocando nela', async () => {
    await openTabs(0);
    expect(screen.queryByText('Contatos')).toBeNull();
    await fireEvent.press(await screen.findByLabelText('Abrir o menu'));
    expect(await screen.findByText('Contatos')).toBeTruthy();
    expect(screen.queryByText('Boa noite, Carla')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Fechar o menu'));
    await waitFor(() => expect(screen.queryByText('Contatos')).toBeNull());
    expect(screen.getByText('Boa noite, Carla')).toBeTruthy();
  });

  test('puxar da borda abre, e a escolha leva à tela e recolhe o menu', async () => {
    await openTabs(0);
    await drag(260, 300);
    await fireEvent.press(await screen.findByText('Contatos'));
    expect(screen).toHavePathname('/contatos');
    await testRouter.back();
    expect(screen).toHavePathname('/inicio');
    await waitFor(() => expect(screen.queryByText('Atendimentos')).toBeNull());
  });

  test('puxar pouco não abre', async () => {
    await openTabs(0);
    await drag(60, 0);
    expect(screen.queryByText('Contatos')).toBeNull();
  });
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

describe('troca de escritório', () => {
  const inSilva = {
    ...ME,
    memberships: [
      ...ME.memberships,
      { tenantId: 't-lima', tenantName: 'Lima Advocacia', tenantStatus: 'ACTIVE' as const },
    ],
  };
  const inLima = { ...inSilva, tenant: { ...ME.tenant!, id: 't-lima', name: 'Lima Advocacia' } };

  test('volta ao Início, e as abas não guardam as escolhas do escritório anterior', async () => {
    await openTabs(0, inSilva);
    server.on({ 'POST /auth/switch-tenant': () => server.on({ 'GET /auth/me': inLima }) });
    await testRouter.push('/agenda');
    await fireEvent.press(await screen.findByText('Responsável: todos'));
    expect(screen.getByText('Responsável: Carla')).toBeTruthy();

    await testRouter.push('/inicio');
    await fireEvent.press(await screen.findByLabelText('Abrir o menu'));
    await fireEvent.press(await screen.findByText('Trocar de escritório'));
    await fireEvent.press(await screen.findByText('Lima Advocacia'));
    expect(await screen.findByText('Escritório alterado.')).toBeTruthy();
    expect(screen).toHavePathname('/inicio');
    await testRouter.push('/agenda');
    expect(await screen.findByText('Responsável: todos')).toBeTruthy();
  });

  test('quando o acesso muda sozinho, o detalhe aberto do escritório anterior também fecha', async () => {
    await openTabs(0, inSilva);
    await testRouter.push('/processos/p1');
    server.on({
      'GET /matters/p1': new Refusal(409, 'SESSION_CONTEXT_CHANGED'),
      'GET /auth/me': inLima,
    });
    await act(async () => void (await api.get('/matters/p1').catch(() => undefined)));
    await waitFor(() => expect(screen).toHavePathname('/inicio'));
    expect(testRouter.canGoBack()).toBe(false);
  });
});
