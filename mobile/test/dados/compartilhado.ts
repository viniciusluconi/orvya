/** Dados fictícios das peças usadas em várias telas: comentários, etiquetas, visões salvas e histórico. */

export const MEMBERS = [
  { userId: 'u-carla', name: 'Carla Mendes', email: 'carla@exemplo.com.br', status: 'ACTIVE' },
  { userId: 'u-rafael', name: 'Rafael Prado', email: 'rafael@exemplo.com.br', status: 'ACTIVE' },
  { userId: 'u-julia', name: 'Júlia Prates', email: 'julia@exemplo.com.br', status: 'ACTIVE' },
  { userId: 'u-saiu', name: 'Rafaela Nunes', email: 'rafaela@exemplo.com.br', status: 'INACTIVE' },
].map((member) => ({ ...member, profile: 'AUTONOMOUS_LAWYER', isAdmin: false }));

export const comment = (changes: Record<string, unknown> = {}) => ({
  id: 'k-1',
  text: 'Cliente enviou os extratos.',
  createdAt: '2026-12-21T12:00:00+00:00',
  authorId: 'u-rafael',
  authorName: 'Rafael Prado',
  mentions: [],
  canDelete: false,
  ...changes,
});

export const COMMENTS = [
  comment(),
  comment({
    id: 'k-2',
    text: '@Rafael Prado, obrigada.\nFecho a réplica amanhã.',
    createdAt: '2026-12-21T13:30:00+00:00',
    authorId: 'u-carla',
    authorName: 'Carla Mendes',
    mentions: [{ id: 'u-rafael', name: 'Rafael Prado' }],
    canDelete: true,
  }),
];

export const TAGS = [
  { id: 't-analise', name: 'Em análise', color: 'yellow' },
  { id: 't-urgente', name: 'Urgente', color: 'red' },
  { id: 't-vip', name: 'Cliente antigo', color: 'blue' },
];

export const savedView = (changes: Record<string, unknown> = {}) => ({
  id: 'v-1',
  module: 'MATTERS',
  name: 'Cíveis importantes',
  visibility: 'PERSONAL',
  teamId: null,
  teamName: null,
  ownerId: 'u-carla',
  ownerName: 'Carla Mendes',
  config: { params: { important: '1' } },
  canEdit: true,
  canDelete: true,
  ...changes,
});

export const historyItem = (changes: Record<string, unknown> = {}) => ({
  auditId: 'a-1',
  at: '2026-12-20T15:00:00.000Z',
  kind: 'CHANGE',
  field: 'name',
  label: 'Nome',
  before: 'Marina Torres',
  after: 'Marina Torres Dias',
  beforeText: 'Marina Torres',
  afterText: 'Marina Torres Dias',
  actorId: 'u-rafael',
  actorName: 'Rafael Prado',
  source: 'PERSON',
  restored: false,
  restorable: true,
  ...changes,
});

export const HISTORY = [
  historyItem(),
  historyItem({
    auditId: 'a-2',
    field: 'nickname',
    label: 'Apelido',
    beforeText: null,
    afterText: 'Mari',
    source: 'CAPTAIN',
    restored: true,
  }),
  historyItem({
    auditId: 'a-3',
    field: 'phones',
    label: 'Telefones',
    beforeText: '(11) 90000-0001',
    afterText: '(11) 90000-0002',
    actorId: null,
    actorName: null,
    source: 'IMPORT',
    restorable: false,
  }),
  historyItem({
    auditId: 'a-0',
    kind: 'CREATE',
    field: null,
    label: 'Cadastro',
    beforeText: null,
    afterText: null,
    restorable: false,
  }),
];
