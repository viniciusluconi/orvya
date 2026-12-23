import type {
  ConsultationDetail,
  ConsultationListItem,
  ConsultationNote,
  ConsultationsPage,
} from '@/features/atendimentos/types';

// Atendimentos fictícios para os testes de tela.

export const NOTES: ConsultationNote[] = [
  {
    id: 'n2',
    contentHtml: '<p>Cliente trouxe os comprovantes de pagamento.</p>',
    authorId: 'u-carla',
    authorName: 'Carla Mendes',
    occurredAt: '2026-12-16T21:13:00.000Z',
    permissions: { canEdit: true, canDelete: true },
  },
  {
    id: 'n1',
    contentHtml: '<p>Primeira conversa por telefone.</p>',
    authorId: 'u-rafael',
    authorName: 'Rafael Costa',
    occurredAt: '2026-12-14T13:05:00.000Z',
    permissions: { canEdit: true, canDelete: true },
  },
];

export const CONSULTATION: ConsultationDetail = {
  id: 'a1',
  subject: 'Revisão de contrato de aluguel',
  status: 'ACTIVE',
  clientIds: ['c1'],
  clients: [{ id: 'c1', name: 'Marina Prates' }],
  matterId: null,
  matter: null,
  responsibleId: 'u-rafael',
  responsibleName: 'Rafael Costa',
  lastNoteAt: '2026-12-16T21:13:00.000Z',
  waitingOn: null,
  waitingSince: null,
  tags: [],
  closedAt: null,
  createdAt: '2026-12-14T13:05:00.000Z',
  permissions: { canEdit: true, canDelete: true },
  notes: NOTES,
};

/** Atendimento do teste com o que ele precisar de diferente. */
export const consultation = (changes: Partial<ConsultationDetail> = {}): ConsultationDetail => ({
  ...CONSULTATION,
  ...changes,
});

export const listItem = (changes: Partial<ConsultationListItem> = {}): ConsultationListItem => {
  const { matterId: _matterId, notes, ...base } = CONSULTATION;
  return { ...base, notesCount: notes.length, ...changes };
};

export const page = (items: ConsultationListItem[], grandTotal = items.length): ConsultationsPage => ({
  items,
  nextCursor: null,
  total: items.length,
  grandTotal,
});
