import type { DocumentKind } from '@orvya/shared';

/** Item de GET /documents. */
export interface DocumentItem {
  id: string;
  kind: DocumentKind;
  /** Título do documento em toda parte. */
  description: string;
  /** Só nos links. */
  url: string | null;
  /** Vazio nos links e no documento padrão escrito no Orvya, que vira PDF ao abrir. */
  fileName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  templateId: string | null;
  /** Vazio também quando o modelo foi excluído. */
  template: { id: string; title: string } | null;
  matterId: string | null;
  matter: { id: string; title: string; type: 'LAWSUIT' | 'CASE' } | null;
  consultationId: string | null;
  consultation: { id: string; subject: string } | null;
  contactId: string | null;
  contact: { id: string; name: string } | null;
  responsibleId: string;
  createdById: string;
  /** Visível no Portal do Cliente. */
  shareWithClient: boolean;
  /** Quem criou, o responsável ou um coordenador. Não considera o escritório só para consulta. */
  canEdit: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Item de GET /document-templates; só os campos que o app usa. */
export interface DocumentTemplate {
  id: string;
  title: string;
  /** Nome do documento gerado, que pode ter variáveis (`${Nome_pessoa}`). */
  fileName: string;
  /** Preenchido nos modelos em Word. */
  storageKey: string | null;
  /** Variáveis próprias, perguntadas na hora de gerar. */
  customVariables: { name: string; label: string }[];
}
