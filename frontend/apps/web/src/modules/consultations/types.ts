import type { TagRef } from '../tags/api';

// Tipos das respostas da API de atendimentos (apps/api/src/modules/consultations).

/** De quem é a vez no atendimento ativo. */
export type WaitingOn = 'CLIENT' | 'OFFICE';
export const WAITING_ON_LABEL: Record<WaitingOn, string> = {
  CLIENT: 'Aguardando o cliente',
  OFFICE: 'Aguardando o escritório',
};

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
  waitingOn?: WaitingOn | null;
  waitingSince?: string | null;
  tags?: TagRef[];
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
  /** Conteúdo aberto: volta no `If-Match` da edição. */
  version?: string;
  contentHtml: string;
  authorId: string;
  authorName: string | null;
  occurredAt: string;
  permissions: { canEdit: boolean; canDelete: boolean };
}

export interface ConsultationDetail {
  id: string;
  /** Conteúdo aberto: volta no `If-Match` da edição. */
  version?: string;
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
  waitingOn?: WaitingOn | null;
  waitingSince?: string | null;
  tags?: TagRef[];
  createdAt: string;
  notes: ConsultationNote[];
  permissions: { canEdit: boolean; canDelete: boolean };
}
