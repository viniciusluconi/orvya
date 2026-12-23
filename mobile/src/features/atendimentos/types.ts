import type { TagRef } from '@/features/etiquetas/Tags';
import type { CursorPage } from '@/lib/lists';

/** De quem é a vez no atendimento ativo. */
export type WaitingOn = 'CLIENT' | 'OFFICE';

export const WAITING_ON_LABEL: Record<WaitingOn, string> = {
  CLIENT: 'Aguardando o cliente',
  OFFICE: 'Aguardando o escritório',
};

export type ConsultationStatus = 'ACTIVE' | 'CLOSED';

interface RecordPermissions {
  canEdit: boolean;
  canDelete: boolean;
}

/** Campos iguais na lista e no detalhe. */
interface ConsultationBase {
  id: string;
  subject: string;
  status: ConsultationStatus;
  clientIds: string[];
  /** O nome vem "—" quando o contato não existe mais. */
  clients: { id: string; name: string }[];
  matter: { id: string; title: string; type: 'LAWSUIT' | 'CASE' } | null;
  responsibleId: string;
  responsibleName: string | null;
  lastNoteAt: string | null;
  waitingOn: WaitingOn | null;
  waitingSince: string | null;
  tags: TagRef[];
  closedAt: string | null;
  createdAt: string;
  permissions: RecordPermissions;
}

/** Item de GET /consultations. */
export interface ConsultationListItem extends ConsultationBase {
  notesCount: number;
}

export interface ConsultationsPage extends CursorPage<ConsultationListItem> {
  total: number;
  /** Todos os atendimentos que a pessoa vê, sem os filtros. */
  grandTotal: number;
}

export interface ConsultationNote {
  id: string;
  contentHtml: string;
  authorId: string;
  authorName: string | null;
  occurredAt: string;
  permissions: RecordPermissions;
}

/** GET /consultations/{id}, que toda gravação do atendimento também devolve. */
export interface ConsultationDetail extends ConsultationBase {
  matterId: string | null;
  /** Do mais novo para o mais antigo, todos. */
  notes: ConsultationNote[];
}
