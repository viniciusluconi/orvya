import * as Notifications from 'expo-notifications';
import { hrefFor } from '@/lib/links';
import { secureStore } from '@/lib/secure-store';
import { session } from '@/lib/session';
import { storage } from '@/lib/storage';
import { server } from '../servidor';

const mockTasks = new Map<string, (body: { data: unknown }) => Promise<void>>();
jest.mock('expo-task-manager', () => ({
  defineTask: (name: string, run: (body: { data: unknown }) => Promise<void>) => mockTasks.set(name, run),
}));
jest.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 6 },
  AndroidNotificationVisibility: { PRIVATE: 2 },
  setNotificationChannelAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'ok'),
}));

const schedule = jest.mocked(Notifications.scheduleNotificationAsync);
const notices = jest.requireActual<typeof import('@/features/notificacoes/androidNotices')>(
  '@/features/notificacoes/androidNotices',
);
const message = { alertId: 'a1', tenantId: 't1', userId: 'u-carla' };
/** O Firebase acorda o app fechado: só a tarefa roda. */
const arrive = (data: unknown = message) => mockTasks.get(notices.TASK)!({ data: { data } });

beforeEach(async () => {
  schedule.mockClear();
  storage.set('avisos-de', 'u-carla');
  storage.set('instalado', true);
  await session.clear();
  await secureStore.set('sessao', 'sessao-ficticia-do-teste-123456');
});

test('com o app fechado, busca o texto do aviso e monta a notificação', async () => {
  server.on({
    'GET /alerts/a1': {
      id: 'a1',
      category: 'CALENDAR',
      title: 'Audiência amanhã',
      body: 'Conciliação às 14:00',
      link: '/app/agenda?activity=x1',
    },
  });
  await arrive();
  expect(schedule).toHaveBeenCalledWith({
    identifier: 'a1',
    content: {
      title: 'Audiência amanhã',
      body: 'Conciliação às 14:00',
      data: { alertId: 'a1', tenantId: 't1', link: '/app/agenda?activity=x1' },
    },
    trigger: { channelId: notices.CHANNEL },
  });
  const { data } = schedule.mock.calls[0][0].content;
  expect(notices.readNotice(data)).toEqual({ alertId: 'a1', tenantId: 't1', link: '/app/agenda?activity=x1' });
  expect(hrefFor(notices.readNotice(data)!.link)).toBeTruthy();
});

test('sem conseguir o texto, avisa sem dizer do que se trata', async () => {
  await secureStore.remove('sessao');
  await arrive();
  expect(schedule.mock.calls[0][0].content).toMatchObject({ title: 'Novo aviso do escritório' });
});

test('o aviso de outra pessoa, ou depois da saída, não aparece', async () => {
  await arrive({ ...message, userId: 'u-outro' });
  storage.remove('avisos-de');
  await arrive();
  await arrive({});
  expect(schedule).not.toHaveBeenCalled();
});
