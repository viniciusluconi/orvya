import type { PublicationSuggestion } from '@orvya/shared';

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
  status: 'RECEIVED' | 'ASSIGNED' | 'REJECTED';
  matterId: string | null;
  matter: MatterRef | null;
  matterSuggestion: MatterRef | null;
  treatedByName: string | null;
  treatedAt: string | null;
  activitiesCount: number;
}

export interface PublicationSearch {
  id: string;
  kind: 'DIARIO' | 'INTIMACAO';
  personKind: 'PF' | 'PJ';
  name: string;
  homonymRisk: boolean;
  oabNumber: string | null;
  oabUf: string | null;
  cpf: string | null;
  scope: 'ALL' | 'ONE_STATE' | 'MANY_STATES';
  states: string[];
  courtCodes: string[];
  recipientIds: string[];
  isActive: boolean;
  activeFrom: string;
  createdAt: string;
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
