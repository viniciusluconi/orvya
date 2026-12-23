import { ActionSheetIOS, Alert } from 'react-native';
import type {
  Publication,
  PublicationActivity,
  PublicationAnalysis,
  PublicationDetail,
  PublicationSearch,
  PublicationSuggestion,
} from '@/features/publicacoes/types';

// Publicações fictícias: nomes, números e textos inventados para os testes.

export const TEXT =
  'Intimação: fica a parte autora intimada para, no prazo de 15 (quinze) dias, apresentar réplica à contestação.';

export const MATTER = {
  id: 'p1',
  recordNumber: '0012',
  label: 'Marina Prates x Banco Aurora S.A.',
  sublabel: '1000123-64.2026.8.26.0100',
};

export const publication = (changes: Partial<Publication> = {}): Publication => ({
  id: 'pub-1',
  source: 'DJEN',
  publishedAt: '2026-12-21T15:00:00.000Z',
  journal: 'TJSP',
  content: TEXT,
  cnjNumber: '10001236420268260100',
  cnjFormatted: '1000123-64.2026.8.26.0100',
  communicationType: 'Intimação',
  status: 'RECEIVED',
  matter: null,
  matterSuggestion: null,
  treatedByName: null,
  treatedAt: null,
  createdAt: '2026-12-21T18:20:00.000Z',
  activitiesCount: 0,
  ...changes,
});

export const page = (items: Publication[], total = items.length, nextCursor: string | null = null) => ({
  items,
  total,
  nextCursor,
});

export const counts = (received: number, assigned = 0, rejected = 0) => ({
  RECEIVED: received,
  ASSIGNED: assigned,
  REJECTED: rejected,
  searches: 2,
});

export const detail = (changes: Partial<PublicationDetail> = {}): PublicationDetail => ({
  ...publication(),
  search: { id: 's1', name: 'Carla Mendes', oabNumber: '123456', oabUf: 'SP' },
  activities: [],
  ...changes,
});

export const DEADLINE: PublicationSuggestion = {
  type: 'DEADLINE',
  title: 'Prazo para réplica',
  dueDate: '2027-02-12',
  reason: 'Publicação menciona "prazo de 15 dias", contados em dias úteis.',
};

export const HEARING: PublicationSuggestion = {
  type: 'HEARING',
  title: 'Audiência de conciliação',
  startAt: '2027-03-18T17:30:00.000Z',
  reason: 'Data de audiência encontrada no texto (18/03/2027).',
};

export const activity = (changes: Partial<PublicationActivity> = {}): PublicationActivity => ({
  id: 'a1',
  type: 'DEADLINE',
  title: 'Apresentar réplica',
  status: 'OPEN',
  dueDate: '2027-02-12T00:00:00.000Z',
  startAt: null,
  allDay: false,
  responsibleName: 'Rafael Costa',
  ...changes,
});

export const search = (changes: Partial<PublicationSearch> = {}): PublicationSearch => ({
  id: 's1',
  personKind: 'PF',
  name: 'Carla Mendes',
  homonymRisk: false,
  oabNumber: '123456',
  oabUf: 'SP',
  cpf: null,
  scope: 'ALL',
  states: [],
  recipientIds: ['u-carla'],
  isActive: true,
  activeFrom: '2026-01-10T12:00:00.000Z',
  lastError: null,
  lastErrorAt: null,
  ...changes,
});

export const searches = (items: PublicationSearch[], limit = 15) => ({
  items,
  limit,
  used: items.filter(({ isActive }) => isActive).length,
  provider: { name: 'DJEN', automatic: true },
});

export const analysis = (changes: Partial<PublicationAnalysis> = {}): PublicationAnalysis => ({
  result: {
    summary: 'O juízo intimou a parte autora a responder à contestação do banco.',
    actDescription: 'Intimação para réplica',
    action: 'Apresentar réplica à contestação.',
    attention: ['Conferir os documentos juntados pelo banco.'],
    suggestions: [{ ...DEADLINE, title: 'Réplica à contestação', reason: 'CPC, art. 351.' }],
  },
  notes: [],
  automatic: true,
  at: '2026-12-21T18:25:00.000Z',
  ...changes,
});

/** Assistente ligado para as publicações do escritório. */
export const ASSISTANT_ON = {
  available: true,
  ready: true,
  canUse: true,
  features: { publications: true, copilot: true },
  reason: null,
};

export const MEMBERS = [
  { userId: 'u-carla', name: 'Carla Mendes', status: 'ACTIVE' },
  { userId: 'u-rafael', name: 'Rafael Costa', status: 'ACTIVE' },
  { userId: 'u-andre', name: 'André Castro', status: 'INACTIVE' },
].map((member) => ({ ...member, email: 'pessoa@exemplo.com.br', profile: 'COORDINATOR', isAdmin: false }));

/** Responde às próximas perguntas do sistema e guarda o que foi perguntado: "título texto". */
export function answerAlert(label: string) {
  const asked: string[] = [];
  jest.spyOn(Alert, 'alert').mockImplementation((title, message, buttons) => {
    asked.push([title, message].filter(Boolean).join(' '));
    buttons?.find((button) => button.text === label)?.onPress?.();
  });
  return asked;
}

/** Escolhe um item dos próximos menus e guarda os itens de cada um. */
export function answerMenu(label: string) {
  const shown: string[][] = [];
  jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation(({ options }, choose) => {
    shown.push(options);
    choose(options.indexOf(label));
  });
  return shown;
}
