export interface DocumentItem {
  id: string;
  kind: 'FILE' | 'LINK' | 'STANDARD';
  description: string;
  url: string | null;
  fileName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  templateId: string | null;
  template: { id: string; title: string } | null;
  contentHtml?: string | null;
  matterId: string | null;
  matter: { id: string; title: string; type?: string } | null;
  consultationId: string | null;
  consultation: { id: string; subject: string } | null;
  contactId: string | null;
  contact: { id: string; name: string } | null;
  responsibleId: string;
  createdById: string;
  shareWithClient: boolean;
  /** Compartilhado e visto por algum cliente com acesso ao portal; sem cliente ou sem portal, ninguém vê. */
  clientCanView?: boolean;
  canEdit: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Variável que o modelo usa e que vai sair em branco (`generated-missing`). */
export interface MissingVariable {
  name: string;
  group: string;
  label: string;
}

export interface DocumentTemplate {
  id: string;
  title: string;
  contentHtml: string;
  fileName: string;
  storageKey?: string | null;
  sourceName?: string | null;
  customVariables: { name: string; label: string }[];
  position: number;
  authorId: string | null;
  authorName?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TemplateVariableGroup {
  group: string;
  items: { key: string; label: string }[];
}
