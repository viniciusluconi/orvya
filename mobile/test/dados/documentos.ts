import type {
  EnvelopeDetail,
  EnvelopeItem,
  EnvelopeRecipient,
  SignatureConnection,
  SituationCounts,
} from '@/features/assinaturas/types';
import type { DocumentItem, DocumentTemplate } from '@/features/documentos/types';
import type { PickedFile } from '@/lib/files';

/** Documentos e envelopes fictícios. Nomes, endereços e códigos inventados. */

export const MEMBERS = [
  { userId: 'u-carla', name: 'Carla Mendes', status: 'ACTIVE' },
  { userId: 'u-rafael', name: 'Rafael Costa', status: 'ACTIVE' },
  { userId: 'u-antiga', name: 'Júlia Reis', status: 'INACTIVE' },
];

export const documentItem = (changes: Partial<DocumentItem> = {}): DocumentItem => ({
  id: 'd1',
  kind: 'FILE',
  description: 'Petição inicial',
  url: null,
  fileName: 'Petição inicial – ação.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 250_000,
  templateId: null,
  template: null,
  matterId: 'p1',
  matter: { id: 'p1', title: 'Helena Prates x Banco Horizonte', type: 'LAWSUIT' },
  consultationId: null,
  consultation: null,
  contactId: 'c1',
  contact: { id: 'c1', name: 'Helena Prates' },
  responsibleId: 'u-rafael',
  createdById: 'u-carla',
  shareWithClient: false,
  canEdit: true,
  createdAt: '2026-12-20T13:00:00.000Z',
  updatedAt: '2026-12-21T13:00:00.000Z',
  ...changes,
});

export const LINK = documentItem({
  id: 'd2',
  kind: 'LINK',
  description: 'Pasta de provas',
  url: 'https://exemplo.com.br/provas',
  fileName: null,
  mimeType: null,
  sizeBytes: null,
  matterId: null,
  matter: null,
});

/** Documento padrão escrito no Orvya: sem arquivo, sai em PDF. */
export const STANDARD = documentItem({
  id: 'd3',
  kind: 'STANDARD',
  description: 'Procuração — Helena Prates',
  fileName: null,
  mimeType: null,
  sizeBytes: null,
  templateId: 'm1',
  template: { id: 'm1', title: 'Procuração' },
  matterId: null,
  matter: null,
  consultationId: 'a1',
  consultation: { id: 'a1', subject: 'Revisão de contrato' },
});

export const pageOf = <T>(items: T[], extra: { nextCursor?: string | null; total?: number } = {}) => ({
  items,
  nextCursor: null,
  total: items.length,
  ...extra,
});

export const pickedFile = (changes: Partial<PickedFile> = {}): PickedFile => ({
  uri: `file:///escolhidos/${changes.name ?? 'contrato.pdf'}`,
  name: 'contrato.pdf',
  mime: 'application/pdf',
  size: 120_000,
  ...changes,
});

export const template = (changes: Partial<DocumentTemplate> = {}): DocumentTemplate => ({
  id: 'm1',
  title: 'Procuração',
  fileName: 'Procuração — ${Nome_pessoa}',
  storageKey: 'modelos/m1.docx',
  customVariables: [],
  ...changes,
});

export const CONNECTED: SignatureConnection = {
  connected: true,
  status: 'ACTIVE',
  lastSyncAt: '2026-12-22T12:00:00.000Z',
  provision: null,
};

export const COUNTS: SituationCounts = {
  all: 5,
  progress: 2,
  expiring: 1,
  completed: 1,
  drafts: 1,
  closed: 0,
  deleted: 3,
  unseen: 1,
};

export const envelopeItem = (changes: Partial<EnvelopeItem> = {}): EnvelopeItem => ({
  id: 'e1',
  subject: 'Contrato de honorários — Helena',
  status: 'sent',
  statusLabel: 'Em curso',
  progress: 50,
  waitingFor: 'Otávio Lemos',
  recipientsText: 'Helena Prates, Otávio Lemos',
  senderName: 'Carla Mendes',
  origin: 'ORVYA',
  createdBy: { id: 'u-carla', name: 'Carla Mendes' },
  contact: { id: 'c1', name: 'Helena Prates' },
  matter: { id: 'p1', title: 'Helena Prates x Banco Horizonte', cnjNumber: null },
  matterRestricted: false,
  signedDocumentId: null,
  expiresAt: '2099-01-10T15:00:00.000Z',
  completedAt: null,
  updatedAt: '2026-12-21T18:10:00.000Z',
  deletedAt: null,
  deletedBy: null,
  ...changes,
});

export const recipient = (changes: Partial<EnvelopeRecipient> = {}): EnvelopeRecipient => ({
  id: 1,
  type: 'signer',
  typeLabel: 'Assinatura obrigatória',
  roleName: null,
  name: 'Helena Prates',
  email: 'helena@exemplo.com.br',
  phone: null,
  channel: 'email',
  authMethod: 'signature',
  authLabel: null,
  requireTaxId: false,
  taxId: null,
  hasAccessCode: false,
  whatsappAuth: false,
  smsAuth: false,
  privateMessage: null,
  routingOrder: 1,
  status: 'signed',
  statusLabel: 'Assinado',
  current: false,
  sentAt: '2026-12-20T12:00:00+00:00',
  deliveredAt: '2026-12-20T13:00:00+00:00',
  signedAt: '2026-12-20T18:10:00+00:00',
  declinedAt: null,
  declineReason: null,
  contact: { id: 'c1', name: 'Helena Prates' },
  ...changes,
});

export const envelopeDetail = (changes: Partial<EnvelopeDetail> = {}): EnvelopeDetail => ({
  ...envelopeItem(),
  message: null,
  signingOrder: false,
  currentRoutingOrder: 1,
  sender: { name: 'Carla Mendes', email: 'carla@exemplo.com.br' },
  voidReason: null,
  reminders: { enabled: true, delayDays: 2, frequencyDays: 3 },
  expiration: { enabled: true, afterDays: 30, warnDays: 3 },
  hasCertificate: false,
  proofs: { timestamp: null, seal: null, package: false },
  createdAt: '2026-12-20T11:00:00.000Z',
  sentAt: '2026-12-20T12:00:00.000Z',
  voidedAt: null,
  declinedAt: null,
  documents: [{ id: 1, name: 'Contrato.pdf', pages: 4, size: 184_000 }],
  recipients: [
    recipient(),
    recipient({
      id: 2,
      name: 'Otávio Lemos',
      email: null,
      phone: '5511987654321',
      channel: 'whatsapp',
      authMethod: 'whatsapp',
      status: 'delivered',
      statusLabel: 'Visualizado',
      current: true,
      signedAt: null,
      contact: null,
    }),
  ],
  signedDocument: null,
  stale: false,
  staleReason: null,
  missing: false,
  lastSyncedAt: '2026-12-22T12:00:00.000Z',
  ...changes,
});
