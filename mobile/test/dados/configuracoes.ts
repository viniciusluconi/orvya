import { Alert } from 'react-native';
import type { AssistantAccount, AssistantUsage } from '@/features/configuracoes/assistente/account';
import type { OfficeTeam } from '@/features/configuracoes/equipes/teams';
import type { Office } from '@/features/configuracoes/escritorio/office';
import type { Tag } from '@/features/configuracoes/etiquetas/tags';
import type { Holiday } from '@/features/configuracoes/feriados/holidays';
import type { OfficeMember } from '@/features/configuracoes/usuarios/members';

/** Dados fictícios das telas de Configurações, no formato da API. */

/** Responde à próxima pergunta do sistema tocando no botão com este nome, e guarda o que ela dizia. */
export const answerAlert = (label: string) =>
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
    buttons?.find((button) => button.text === label)?.onPress?.();
  });

export const OFFICE: Office & Record<string, unknown> = {
  id: 't-silva',
  name: 'Silva Advocacia',
  document: '11222333000181',
  oabNumber: 'SP 12.345',
  ccm: null,
  email: 'contato@exemplo.com.br',
  phone: '(11) 3000-2026',
  website: 'www.exemplo.com.br',
  address: {
    type: 'BUSINESS',
    zipCode: '01000-000',
    street: 'Rua das Flores',
    number: '100',
    district: 'Centro',
    complement: 'Sala 3',
    city: 'São Paulo',
    state: 'SP',
    country: 'Brasil',
  } as Office['address'],
  practiceAreas: ['Cível', 'Trabalhista'],
  deadlineRecessSuspension: true,
  consultationWaitDays: 3,
  legalName: null,
  piecesCity: null,
  legalProfile: null,
  timezone: 'America/Sao_Paulo',
  status: 'ACTIVE',
  hasLogo: false,
};

export const member = (changes: Partial<OfficeMember>): OfficeMember => ({
  id: 'm-rafael',
  userId: 'u-rafael',
  name: 'Rafael Prado',
  email: 'rafael@exemplo.com.br',
  profile: 'AUTONOMOUS_LAWYER',
  isAdmin: false,
  canAccessFinancial: true,
  canAccessHonoraries: false,
  status: 'ACTIVE',
  inviteExpiresAt: null,
  inviteCancelled: false,
  isMe: false,
  ...changes,
});

export const CARLA = member({
  id: 'm-carla',
  userId: 'u-carla',
  name: 'Carla Mendes',
  email: 'carla@exemplo.com.br',
  profile: 'COORDINATOR',
  isAdmin: true,
  canAccessHonoraries: true,
  isMe: true,
});
export const RAFAEL = member({});
export const HELENA = member({
  id: 'm-helena',
  userId: 'u-helena',
  name: 'Helena Duarte',
  email: 'helena@exemplo.com.br',
  profile: 'COLLABORATOR',
  canAccessFinancial: false,
  status: 'INVITED',
  inviteExpiresAt: '2099-01-10T15:00:00.000Z',
});
export const PAULO = member({
  id: 'm-paulo',
  userId: 'u-paulo',
  name: 'Paulo Reis',
  email: 'paulo@exemplo.com.br',
  profile: 'SUPERVISED_LAWYER',
  canAccessFinancial: false,
  status: 'INACTIVE',
});
export const LIA = member({
  id: 'm-lia',
  userId: 'u-lia',
  name: 'Lia Campos',
  email: 'lia@exemplo.com.br',
  profile: 'COLLABORATOR',
  canAccessFinancial: false,
  status: 'INACTIVE',
  inviteCancelled: true,
});
export const MEMBERS = [CARLA, HELENA, LIA, PAULO, RAFAEL];

export const usage = (used: number, max: number) => ({
  limits: {},
  usage: {},
  seats: { used, max, available: Math.max(0, max - used) },
});

export const TEAMS: OfficeTeam[] = [
  {
    id: 'e-civel',
    name: 'Equipe Cível',
    members: [
      { userId: 'u-carla', name: 'Carla Mendes' },
      { userId: 'u-paulo', name: 'Paulo Reis' },
    ],
  },
  { id: 'e-trab', name: 'Equipe Trabalhista', members: [{ userId: 'u-rafael', name: 'Rafael Prado' }] },
];

export const TAGS: Tag[] = [
  { id: 'g-vip', name: 'VIP', color: 'blue', usage: { CONTACT: 2, MATTER: 1, CONSULTATION: 0 } },
  { id: 'g-nova', name: 'Indicação', color: 'green', usage: { CONTACT: 0, MATTER: 0, CONSULTATION: 0 } },
];

export const holidaysOf = (year: number): Holiday[] => [
  {
    id: `nat-${year}-01-01`,
    date: `${year}-01-01`,
    name: 'Confraternização Universal',
    scope: 'NACIONAL',
    uf: null,
    city: null,
    isNational: true,
  },
  {
    id: 'f-cidade',
    date: `${year}-07-14`,
    name: 'Aniversário da cidade',
    scope: 'MUNICIPAL',
    uf: 'SP',
    city: 'Campinas',
    isNational: false,
  },
];

export const ACCOUNT: AssistantAccount = {
  available: true,
  ready: true,
  features: {
    editor: true,
    publications: true,
    matters: true,
    copilot: true,
    knowledge: false,
    research: true,
    triage: true,
  },
  members: 'ALL',
  monthlyCreditLimit: null,
  usage: {
    month: '2026-12',
    actions: 42,
    planCredits: 500,
    total: 500,
    used: 123.46,
    left: 376.54,
    low: false,
    blocked: false,
  },
};

export const ASSISTANT_USAGE: AssistantUsage = {
  byFeature: { EDITOR: 10, COPILOT: 113.46 },
  byUser: [
    { userId: 'u-carla', name: 'Carla Mendes', credits: 100 },
    { userId: 'u-rafael', name: 'Rafael Prado', credits: 23.46 },
  ],
  failed: 2,
};
