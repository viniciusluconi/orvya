// Tipos das respostas da API de atendimentos (apps/api/src/modules/consultations).

export interface ConsultationListItem {
  permissions: { canEdit: boolean; canDelete: boolean };
  id: string;
  subject: string;
  status: 'ACTIVE' | 'CLOSED';
  clientIds: string[];
  clients: { id: string; name: string }[];
  matter: { id: string; title: string; type: 'LAWSUIT' | 'CASE' } | null;
  responsibleId: string;
  responsibleName: string | null;
  lastNoteAt: string | null;
  notesCount: number;
  closedAt: string | null;
  createdAt: string;
}

export interface ConsultationsPage {
  items: ConsultationListItem[];
  nextCursor: string | null;
  total: number;
  grandTotal: number;
}

export interface ConsultationNote {
  id: string;
  contentHtml: string;
  authorId: string;
  authorName: string | null;
  occurredAt: string;
  permissions: { canEdit: boolean; canDelete: boolean };
}

export interface ConsultationDetail {
  id: string;
  subject: string;
  status: 'ACTIVE' | 'CLOSED';
  clientIds: string[];
  clients: { id: string; name: string }[];
  matterId: string | null;
  matter: { id: string; title: string; type: 'LAWSUIT' | 'CASE' } | null;
  responsibleId: string;
  responsibleName: string | null;
  createdById: string;
  createdByName: string | null;
  closedAt: string | null;
  lastNoteAt: string | null;
  createdAt: string;
  notes: ConsultationNote[];
  permissions: { canEdit: boolean; canDelete: boolean };
}
