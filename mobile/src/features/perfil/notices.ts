import { emailPrefEnabled, pushPrefEnabled } from '@orvya/shared';
import type { Option } from '@/components/Field';
import type { IconName } from '@/components/Icon';
import type { Perms } from '@/lib/auth';

/**
 * Avisos de "Meu perfil › Notificações", com as opções, a leitura e a gravação do web (ProfilePage.tsx), e o aviso no
 * celular, que só os apps configuram. As frases que citam serviços de terceiros foram trocadas.
 */

/** Preferências como o servidor guarda. Chave ausente vale o padrão: ligado, salvo o e-mail de andamentos e atrasadas. */
export interface NotificationPrefs {
  email?: Record<string, boolean>;
  inApp?: Record<string, boolean>;
  /** Avisos no celular. */
  push?: Record<string, boolean>;
  movementsScope?: { involved?: boolean; allPublic?: boolean };
  dailyDigest?: string;
  dailyReport?: string;
}

export interface Notice {
  key: string;
  icon: IconName;
  label: string;
  hint?: string;
  options: Option[];
  read: (prefs: NotificationPrefs) => string;
  /** Só o que muda: o servidor junta com o que já estava gravado. */
  write: (value: string) => NotificationPrefs;
  /** Tipos de aviso que também chegam ao celular; os resumos diários e as novidades são só por e-mail. */
  push?: string[];
  /** Quem pode receber. Os demais avisos chegam a qualquer pessoa, conforme a responsabilidade dela. */
  visible?: (perms: Perms) => boolean;
}

const BOTH = { value: 'EMAIL_AND_ALERTS', label: 'Receber por email e na área de notificações' };
const ALERTS = { value: 'ALERTS_ONLY', label: 'Receber apenas na área de notificações' };
const NEITHER = { value: 'NONE', label: 'Não receber nem por email nem na área de notificações' };
const NOT_RECEIVE = { value: 'OFF', label: 'Não receber' };

const all = (keys: string[], value: boolean) => Object.fromEntries(keys.map((key) => [key, value]));

/** E-mail e área de notificações; alguns avisos também podem ser desligados por completo. */
const channel = (keys: string[], withNone = false) => ({
  push: keys,
  options: withNone ? [BOTH, ALERTS, NEITHER] : [BOTH, ALERTS],
  read: (prefs: NotificationPrefs) =>
    keys.every((key) => emailPrefEnabled(prefs.email, key))
      ? BOTH.value
      : withNone && keys.every((key) => prefs.inApp?.[key] === false)
        ? NEITHER.value
        : ALERTS.value,
  write: (value: string): NotificationPrefs => ({
    email: all(keys, value === BOTH.value),
    inApp: all(keys, value !== NEITHER.value),
  }),
});

/** Só na área de notificações: liga e desliga. */
const toggle = (key: string, receive = 'Receber na área de notificações') => ({
  push: [key],
  options: [{ value: 'ON', label: receive }, NOT_RECEIVE],
  read: (prefs: NotificationPrefs) => (prefs.inApp?.[key] === false ? 'OFF' : 'ON'),
  write: (value: string): NotificationPrefs => ({ inApp: { [key]: value === 'ON' } }),
});

/** Resumo diário por e-mail, com a frequência. O servidor também aceita `NEVER`, de versões antigas. */
const daily = (key: 'dailyDigest' | 'dailyReport') => ({
  options: [
    { value: 'EVERY_DAY', label: 'Receber por email todos os dias' },
    { value: 'BUSINESS_DAYS', label: 'Receber por email apenas em dias úteis' },
    { value: 'NONE', label: 'Não receber' },
  ],
  read: (prefs: NotificationPrefs) => (prefs[key] === 'NEVER' ? 'NONE' : (prefs[key] ?? 'BUSINESS_DAYS')),
  write: (value: string): NotificationPrefs => ({ [key]: value }),
});

const NOTICE_GROUPS: { title: string; notices: Notice[] }[] = [
  {
    title: 'Processos',
    notices: [
      {
        key: 'movements',
        icon: 'monitor-cloud',
        label: 'Andamentos',
        hint: 'Novos andamentos dos processos monitorados.',
        ...channel(['movements']),
      },
      {
        key: 'publications',
        icon: 'bullhorn',
        label: 'Publicações',
        hint: 'Novas publicações e intimações dos diários.',
        ...channel(['publications'], true),
      },
    ],
  },
  {
    title: 'Agenda e tarefas',
    notices: [
      {
        key: 'events',
        icon: 'calendar-alt',
        label: 'Eventos da agenda',
        hint: 'Eventos, audiências e prazos dos quais você participa.',
        ...channel(['events', 'hearings', 'deadlines']),
      },
      {
        key: 'dailyDigest',
        icon: 'sun',
        label: 'Compromissos do dia (agenda)',
        hint: 'Resumo diário, às 7h, dos compromissos em aberto do dia.',
        ...daily('dailyDigest'),
      },
      {
        key: 'dailyReport',
        icon: 'moon',
        label: 'Relatório do dia (agenda)',
        hint: 'Resumo diário, às 19h, das atividades do dia cumpridas, não cumpridas e pendentes.',
        ...daily('dailyReport'),
      },
      {
        key: 'overdueTasks',
        icon: 'clock',
        label: 'Tarefas atrasadas',
        hint: 'Resumo diário, às 7h, das atividades em aberto que já venceram.',
        ...channel(['overdueTasks']),
      },
      {
        key: 'tasks',
        icon: 'user-check',
        label: 'Tarefas delegadas',
        hint: 'Quando alguém delegar uma tarefa para você.',
        ...channel(['tasks']),
      },
    ],
  },
  {
    title: 'Equipe e atendimento',
    notices: [
      {
        key: 'comments',
        icon: 'comments',
        label: 'Comentários e menções',
        hint: 'Quando alguém mencionar você ou comentar em processo ou atendimento seu ou que você segue.',
        ...channel(['comments'], true),
      },
      {
        key: 'consultationWaiting',
        icon: 'user-clock',
        label: 'Atendimento aguardando o cliente',
        hint: 'Atendimento seu sem retorno do cliente depois do prazo do escritório.',
        ...toggle('consultationWaiting'),
      },
    ],
  },
  {
    title: 'Financeiro e documentos',
    notices: [
      {
        key: 'financial',
        icon: 'dollar-sign',
        label: 'Financeiro',
        hint: 'Faturas vencidas e honorários de êxito a cobrar quando o processo é encerrado.',
        ...toggle('financial'),
      },
      {
        key: 'billPaid',
        icon: 'receipt',
        label: 'Pagamentos de boletos',
        ...toggle('billPaid', 'Receber notificações quando boletos emitidos forem pagos'),
        visible: (perms) => perms.can('financial.access'),
      },
      {
        key: 'clientViewed',
        icon: 'eye',
        label: 'Cliente visualizou',
        hint: 'Boleto ou fatura aberta, documento de assinatura visualizado e documento baixado no Portal do Cliente.',
        ...toggle('clientViewed'),
      },
      {
        key: 'odsign',
        icon: 'signature',
        label: 'Assinatura digital',
        hint: 'Documentos assinados, recusados, cancelados ou expirados, de todo o escritório.',
        ...toggle('odsign'),
        visible: (perms) => perms.feature('odsign'),
      },
    ],
  },
  {
    title: 'Orvya',
    notices: [
      {
        key: 'news',
        icon: 'lightbulb',
        label: 'Novidades e dicas do Orvya',
        hint: 'E-mails ocasionais sobre recursos novos, dicas de uso e conteúdos para escritórios. Dá para sair a qualquer momento pelo link do próprio e-mail.',
        options: [{ value: 'ON', label: 'Receber por email' }, NOT_RECEIVE],
        read: (prefs) => (emailPrefEnabled(prefs.email, 'news') ? 'ON' : 'OFF'),
        write: (value) => ({ email: { news: value === 'ON' } }),
      },
    ],
  },
];

/** Avisos que a pessoa pode receber, por assunto. */
export const noticeGroups = (perms: Perms) =>
  NOTICE_GROUPS.map((group) => ({
    ...group,
    notices: group.notices.filter((notice) => notice.visible?.(perms) ?? true),
  })).filter((group) => group.notices.length > 0);

/** O aviso no celular só sai do aviso gravado na área de notificações: desligada ali, ele não chega. */
export const phoneBlocked = (prefs: NotificationPrefs, keys: string[]) =>
  keys.every((key) => prefs.inApp?.[key] === false);
export const phoneEnabled = (prefs: NotificationPrefs, keys: string[]) =>
  !phoneBlocked(prefs, keys) && keys.every((key) => pushPrefEnabled(prefs.push, key));

/** Preferências com uma mudança ainda não gravada, na mesma junção do servidor. */
export const withChange = (prefs: NotificationPrefs, change: NotificationPrefs): NotificationPrefs => ({
  ...prefs,
  ...change,
  email: { ...prefs.email, ...change.email },
  inApp: { ...prefs.inApp, ...change.inApp },
  push: { ...prefs.push, ...change.push },
  movementsScope: { ...prefs.movementsScope, ...change.movementsScope },
});

const FREQUENCIES: Record<string, string> = {
  EVERY_DAY: 'Por e-mail, todos os dias',
  BUSINESS_DAYS: 'Por e-mail, em dias úteis',
};

/** Escolha atual em poucas palavras, para a linha da lista: "E-mail, notificações e celular". */
export function summaryOf(notice: Notice, prefs: NotificationPrefs): string {
  const value = notice.read(prefs);
  if (value === 'NONE' || value === 'OFF') return NOT_RECEIVE.label;
  if (!notice.push) return FREQUENCIES[value] ?? 'Por e-mail';
  const channels = [
    ...(value === BOTH.value ? ['e-mail'] : []),
    'notificações',
    ...(phoneEnabled(prefs, notice.push) ? ['celular'] : []),
  ];
  if (channels.length === 1) return 'Só notificações';
  const text = `${channels.slice(0, -1).join(', ')} e ${channels.at(-1)}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
