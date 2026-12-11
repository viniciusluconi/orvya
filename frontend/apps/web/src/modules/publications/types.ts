import type { ActivityType, PublicationSuggestion } from '@orvya/shared';

export interface MatterRef {
  id: string;
  recordNumber: string;
  label: string;
  sublabel: string | null;
}

export interface Publication {
  id: string;
  searchId: string | null;
  source: string;
  publishedAt: string;
  journal: string | null;
  content: string;
  cnjNumber: string | null;
  cnjFormatted: string | null;
  /** Tipo da comunicação no DJEN ("Intimação", "Citação", "Edital"…); nulo nas importadas e nas antigas sem tipo. */
  communicationType?: string | null;
  status: 'RECEIVED' | 'ASSIGNED' | 'REJECTED';
  matterId: string | null;
  matter: MatterRef | null;
  matterSuggestion: MatterRef | null;
  treatedByName: string | null;
  treatedAt: string | null;
  activitiesCount: number;
}

/** Atividade criada a partir da publicação, como a página da publicação a lista. */
export interface PublicationActivity {
  id: string;
  type: ActivityType;
  title: string;
  status: 'OPEN' | 'DONE' | 'CANCELED';
  dueDate: string | null;
  startAt: string | null;
  allDay: boolean;
  responsibleName: string | null;
}

/** Página da publicação (`GET /publications/:id`): o item da lista, a pesquisa que a capturou e as atividades dela. */
export interface PublicationDetail extends Publication {
  createdAt: string;
  search: { id: string; name: string; oabNumber: string | null; oabUf: string | null } | null;
  /** Só as que o usuário vê; `activitiesCount` conta todas. */
  activities: PublicationActivity[];
}

/** Anterior e próxima na lista de onde a página foi aberta; `position` é nula quando a publicação já saiu dela. */
export interface PublicationNeighbors {
  previousId: string | null;
  nextId: string | null;
  position: number | null;
  total: number;
}

export type PublicationStatus = Publication['status'];

export interface PublicationSearch {
  id: string;
  kind: 'DIARIO';
  personKind: 'PF' | 'PJ';
  name: string;
  homonymRisk: boolean;
  oabNumber: string | null;
  oabUf: string | null;
  cpf: string | null;
  scope: 'ALL' | 'ONE_STATE' | 'MANY_STATES';
  states: string[];
  recipientIds: string[];
  isActive: boolean;
  activeFrom: string;
  createdAt: string;
  /** Última captura concluída no DJEN. */
  lastSyncAt?: string | null;
  /** Falha da última captura; some quando a leitura seguinte conclui. */
  lastError?: string | null;
  lastErrorAt?: string | null;
}

export interface PublicationCounts {
  RECEIVED: number;
  ASSIGNED: number;
  REJECTED: number;
  searches: number;
}

export interface SuggestionsResponse {
  suggestions: PublicationSuggestion[];
}
