import { describeDevice } from '@/features/perfil/device';
import {
  noticeGroups,
  phoneBlocked,
  phoneEnabled,
  summaryOf,
  withChange,
  type NotificationPrefs,
} from '@/features/perfil/notices';
import type { Perms } from '@/lib/auth';
import { preferences } from '../dados/perfil';

jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: () => undefined }) }));

const perms = (financial: boolean, odsign = true) =>
  ({ can: () => financial, feature: () => odsign }) as unknown as Perms;
const ALL = noticeGroups(perms(true)).flatMap((group) => group.notices);
const notice = (key: string) => ALL.find((item) => item.key === key)!;
const NEW_ACCOUNT: NotificationPrefs = preferences.notificationPrefs;

test('padrão de uma conta nova, igual ao do servidor', () => {
  const values = Object.fromEntries(ALL.map((item) => [item.key, item.read(NEW_ACCOUNT)]));
  expect(values).toEqual({
    movements: 'ALERTS_ONLY',
    publications: 'EMAIL_AND_ALERTS',
    events: 'EMAIL_AND_ALERTS',
    dailyDigest: 'BUSINESS_DAYS',
    dailyReport: 'BUSINESS_DAYS',
    overdueTasks: 'ALERTS_ONLY',
    tasks: 'EMAIL_AND_ALERTS',
    comments: 'EMAIL_AND_ALERTS',
    consultationWaiting: 'ON',
    financial: 'ON',
    billPaid: 'ON',
    clientViewed: 'ON',
    odsign: 'ON',
    news: 'ON',
  });
  // Sem nada gravado vale o mesmo, e a frequência antiga "nunca" também desliga.
  expect(notice('dailyDigest').read({})).toBe('BUSINESS_DAYS');
  expect(notice('dailyReport').read({ dailyReport: 'NEVER' })).toBe('NONE');
});

test('cada escolha grava só as próprias chaves, e os eventos da agenda, as três juntas', () => {
  expect(notice('publications').write('NONE')).toEqual({
    email: { publications: false },
    inApp: { publications: false },
  });
  expect(notice('events').write('ALERTS_ONLY')).toEqual({
    email: { events: false, hearings: false, deadlines: false },
    inApp: { events: true, hearings: true, deadlines: true },
  });
  expect(notice('billPaid').write('OFF')).toEqual({ inApp: { billPaid: false } });
  expect(notice('dailyDigest').write('EVERY_DAY')).toEqual({ dailyDigest: 'EVERY_DAY' });
  expect(notice('news').write('OFF')).toEqual({ email: { news: false } });
});

test('o celular depende da área de notificações', () => {
  expect(phoneEnabled({}, ['tasks'])).toBe(true);
  expect(phoneEnabled({ push: { tasks: false } }, ['tasks'])).toBe(false);
  expect(phoneBlocked({ inApp: { tasks: false } }, ['tasks'])).toBe(true);
  expect(phoneEnabled({ inApp: { tasks: false }, push: { tasks: true } }, ['tasks'])).toBe(false);
});

test('resumo de cada linha', () => {
  const summary = (key: string, prefs: NotificationPrefs) => summaryOf(notice(key), prefs);
  expect(summary('publications', {})).toBe('E-mail, notificações e celular');
  expect(summary('movements', {})).toBe('Notificações e celular');
  expect(summary('movements', { push: { movements: false } })).toBe('Só notificações');
  expect(summary('tasks', { push: { tasks: false } })).toBe('E-mail e notificações');
  expect(summary('publications', notice('publications').write('NONE'))).toBe('Não receber');
  expect(summary('dailyDigest', {})).toBe('Por e-mail, em dias úteis');
  expect(summary('dailyDigest', { dailyDigest: 'EVERY_DAY' })).toBe('Por e-mail, todos os dias');
  expect(summary('news', {})).toBe('Por e-mail');
});

test('uma mudança se junta ao que já estava gravado', () => {
  const next = withChange(NEW_ACCOUNT, { push: { tasks: false }, movementsScope: { involved: true } });
  expect(next.email).toEqual(NEW_ACCOUNT.email);
  expect(next).toMatchObject({ push: { tasks: false }, movementsScope: { involved: true } });
});

test('só saem da lista os avisos que a pessoa nunca recebe', () => {
  const keys = (value: Perms) =>
    noticeGroups(value).flatMap((group) => group.notices.map((item) => item.key));
  expect(keys(perms(false))).not.toContain('billPaid');
  // Chegam também a quem não acessa o financeiro: o responsável pelo honorário e quem enviou o documento.
  expect(keys(perms(false))).toEqual(expect.arrayContaining(['financial', 'clientViewed', 'publications']));
  expect(keys(perms(true, false))).not.toContain('odsign');
});

test('nenhum texto cita serviços de terceiros', () => {
  const texts = ALL.flatMap((item) => [item.label, item.hint, ...item.options.map((option) => option.label)]);
  expect(texts.join(' ')).not.toMatch(/ODSign|Asaas|Hostinger|Reach|push|envelope/i);
});

test.each([
  ['Orvya/2.0.0 (iPhone 15 Pro; iOS 18.2)', 'App Orvya no iPhone 15 Pro', 'mobile'],
  ['Orvya/2.0.0 (iPad Air 11-inch (M2); iOS 18.2)', 'App Orvya no iPad Air 11-inch (M2)', 'mobile'],
  ['Orvya/14 CFNetwork/1568.200.51 Darwin/24.1.0', 'App Orvya no iPhone', 'mobile'],
  ['Orvya/1.4 (Android 14; Pixel 8)', 'App Orvya no Android', 'mobile'],
  [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36 Edg/131.0',
    'Edge no Windows',
    'desktop',
  ],
  [
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.1 Safari/605.1.15',
    'Safari no Mac',
    'desktop',
  ],
  [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) CriOS/131.0 Mobile Safari/604.1',
    'Chrome no iPhone',
    'mobile',
  ],
  [
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0 Mobile Safari/537.36',
    'Chrome no Android',
    'mobile',
  ],
  ['Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Firefox/133.0', 'Firefox no Linux', 'desktop'],
  ['curl/8.5.0', 'Aparelho não identificado', 'desktop'],
  [null, 'Aparelho não identificado', 'desktop'],
])('de onde veio o acesso: %s', (agent, name, icon) => {
  expect(describeDevice(agent)).toEqual({ name, icon });
});
