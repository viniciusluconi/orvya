import { ActionSheetIOS, Alert } from 'react-native';
import type {
  Demands,
  MatterDetail,
  MatterListItem,
  MatterOverview,
  MattersPage,
  MatterParty,
  Movement,
} from '@/features/processos/types';

// Processos fictícios: nomes, números e valores inventados para os testes.

export const CNJ = '10001236420268260100';
export const CNJ_MASKED = '1000123-64.2026.8.26.0100';

export const matterItem = (changes: Partial<MatterListItem> = {}): MatterListItem => ({
  id: 'p1',
  recordNumber: '0001',
  title: 'Marina Prates x Banco Aurora S.A.',
  type: 'LAWSUIT',
  status: 'ACTIVE',
  instance: 'FIRST',
  cnjNumber: CNJ,
  clientNames: ['Marina Prates'],
  subject: 'Juros abusivos',
  actionType: 'Procedimento Comum Cível',
  forum: '2ª Vara Cível / Foro de Santos',
  lastMovementAt: '2026-12-20T15:00:00.000Z',
  isImportant: false,
  isMonitored: true,
  monitorStatus: 'LINKED',
  responsibleId: 'u-carla',
  responsibleTeamId: null,
  createdById: 'u-carla',
  tags: [],
  ...changes,
});

export const mattersPage = (items: MatterListItem[], changes: Partial<MattersPage> = {}): MattersPage => ({
  items,
  nextCursor: null,
  total: items.length,
  grandTotal: 40,
  ...changes,
});

export const party = (changes: Partial<MatterParty> = {}): MatterParty => ({
  id: 'pt1',
  contactId: 'c1',
  contactName: 'Marina Prates',
  roleId: 'r1',
  roleName: 'Autor',
  roleOppositeId: 'r2',
  pole: 'ACTIVE',
  isClient: true,
  isMainClient: true,
  ...changes,
});

export const matterDetail = (changes: Partial<MatterDetail> = {}): MatterDetail => ({
  id: 'p1',
  recordNumber: '0001',
  type: 'LAWSUIT',
  title: 'Marina Prates x Banco Aurora S.A.',
  status: 'ACTIVE',
  instance: 'FIRST',
  cnjNumber: CNJ,
  cnjFormatted: CNJ_MASKED,
  court: { id: 'tj', code: 'TJSP', name: 'Tribunal de Justiça de São Paulo' },
  courtId: 'tj',
  courtDivision: '2ª Vara Cível de Santos/SP',
  courtBranch: null,
  courtForum: null,
  actionType: 'Procedimento Comum Cível',
  tribunalUrl: null,
  subject: 'Juros abusivos em financiamento',
  notes: null,
  claimValue: '144177.3',
  convictionValue: null,
  distributedAt: '2026-02-25T00:00:00.000Z',
  responsibleId: 'u-carla',
  responsibleName: 'Carla Mendes',
  responsibleTeamId: null,
  responsibleTeam: null,
  createdById: 'u-carla',
  createdByName: 'Carla Mendes',
  visibility: 'PUBLIC',
  teamId: null,
  team: null,
  judicialSecrecy: false,
  isImportant: false,
  isMonitored: false,
  monitorStatus: null,
  tagIds: [],
  tags: [],
  parentMatter: null,
  attached: [],
  instances: [],
  fromConsultation: null,
  parties: [
    party(),
    party({
      id: 'pt2',
      contactId: 'c2',
      contactName: 'Banco Aurora S.A.',
      roleId: 'r2',
      roleName: 'Réu',
      roleOppositeId: 'r1',
      pole: 'PASSIVE',
      isClient: false,
      isMainClient: false,
    }),
  ],
  version: 3,
  createdAt: '2026-03-07T15:00:00.000Z',
  permissions: { canEdit: true, canDelete: true },
  ...changes,
});

export const overview = (
  matter: Partial<MatterDetail> = {},
  changes: Partial<Omit<MatterOverview, 'matter'>> = {},
): MatterOverview => ({
  matter: matterDetail(matter),
  movements: { total: 0 },
  publications: { total: 0 },
  instances: { items: [] },
  attachments: { parent: null, children: [] },
  nextActivities: { open: 0, done: 0, overdue: 0, canceled: 0, items: [] },
  documents: { total: 0 },
  ...changes,
});

export const movement = (changes: Partial<Movement> = {}): Movement => ({
  id: 'mv1',
  matterId: 'p1',
  instanceId: null,
  source: 'MANUAL',
  occurredAt: '2026-12-10T17:30:00.000Z',
  contentHtml: '<p>Réplica apresentada.</p>',
  shareWithClient: false,
  responsibleId: 'u-carla',
  responsibleName: 'Carla Mendes',
  createdByName: 'Carla Mendes',
  eventNumber: null,
  courtDocuments: false,
  linkedActivities: [],
  permissions: { canEdit: true, canDelete: true },
  ...changes,
});

/** Andamento do tribunal: título em negrito, complemento e quem movimentou. */
export const courtMovement = (title: string, lines: string[] = [], changes: Partial<Movement> = {}) =>
  movement({
    source: 'AUTOMATIC',
    contentHtml: `<p>${[`<strong>${title}</strong>`, ...lines, 'Movimentado por: SERVENTIA'].join('<br>')}</p>`,
    responsibleId: null,
    responsibleName: null,
    createdByName: null,
    permissions: { canEdit: false, canDelete: false },
    ...changes,
  });

export const demands = (changes: Partial<Demands> = {}): Demands => ({
  matter: { id: 'p1', canEdit: true },
  items: [
    {
      id: 'd1',
      subject: 'Danos morais',
      originalValue: '10000',
      baseDate: '2025-01-01T00:00:00.000Z',
      indexCode: 'IPCA',
      interestPct: '1',
      penaltyPct: null,
      risk: 2,
      riskLabel: 'Possível',
      correctedValue: '12350.4',
      provisionPct: '50',
      provisionValue: '5000.00',
      correctedProvisionValue: '6175.20',
    },
  ],
  totals: {
    original: '10000.00',
    corrected: '12350.40',
    provision: '5000.00',
    correctedProvision: '6175.20',
  },
  lastCorrectedAt: '2026-12-20T15:00:00.000Z',
  ...changes,
});

/** Responde ao próximo alerta com o botão de nome `label`. Devolve o espião, para conferir os textos. */
export const answerAlert = (label: string) =>
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
    const button = buttons?.find(({ text }) => text === label);
    if (!button) throw new Error(`O alerta não tem o botão "${label}"`);
    button.onPress?.();
  });

/** Escolhe `labels`, um por menu aberto, na ordem. Devolve os itens de cada menu, sem o "Cancelar". */
export function chooseFromMenus(...labels: string[]) {
  const menus: string[][] = [];
  jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation(({ options }, callback) => {
    const wanted = labels[menus.length] ?? 'Cancelar';
    menus.push(options.slice(0, -1));
    const index = options.indexOf(wanted);
    if (index < 0) throw new Error(`O menu não tem "${wanted}": ${options.join(', ')}`);
    callback(index);
  });
  return menus;
}
