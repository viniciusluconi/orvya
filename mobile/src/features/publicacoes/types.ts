import type { ActivityStatus, ActivityType, PublicationStatus, PublicationSuggestion } from '@orvya/shared';
import type { CursorPage } from '@/lib/lists';

// Respostas da API de publicações (backend/app/Modules/Publications), só com os campos que o app usa.

export type { PublicationStatus, PublicationSuggestion };

/** Abas da lista: todas, as intimações (pelo tipo da comunicação) e as demais. */
export type PublicationKind = 'ALL' | 'INTIMATION' | 'PUBLICATION';
export type PublicationPeriod = 'all' | '7d' | '30d' | '90d' | '365d';

export interface MatterRef {
  id: string;
  /** Com quatro algarismos: "0012". */
  recordNumber: string;
  label: string;
  /** Número do processo, já com a máscara. */
  sublabel: string | null;
}

/** Item de GET /publications e resposta de concluir, dispensar e restaurar. */
export interface Publication {
  id: string;
  source: string;
  /** Data pura guardada como instante: use sempre `publicationDay`. */
  publishedAt: string;
  journal: string | null;
  /** Texto inteiro, às vezes em HTML: use sempre `publicationText`. */
  content: string;
  cnjNumber: string | null;
  cnjFormatted: string | null;
  /** "Intimação", "Citação", "Edital"; vazio nas antigas e nas adicionadas à mão. */
  communicationType: string | null;
  status: PublicationStatus;
  /** Vazio também quando a pessoa não vê o processo vinculado. */
  matter: MatterRef | null;
  /** Processo com o mesmo número, ainda sem vínculo. */
  matterSuggestion: MatterRef | null;
  treatedByName: string | null;
  treatedAt: string | null;
  createdAt: string;
  /** Todas as atividades, inclusive as que a pessoa não vê. */
  activitiesCount: number;
}

export interface PublicationsPage extends CursorPage<Publication> {
  total: number;
}

/** Atividade criada a partir da publicação. */
export interface PublicationActivity {
  id: string;
  type: ActivityType;
  title: string;
  status: ActivityStatus;
  /** Data pura, com meia-noite em UTC. */
  dueDate: string | null;
  startAt: string | null;
  allDay: boolean;
  responsibleName: string | null;
}

/** GET /publications/{id}. */
export interface PublicationDetail extends Publication {
  /** Nome acompanhado que trouxe a publicação. */
  search: { id: string; name: string; oabNumber: string | null; oabUf: string | null } | null;
  /** Só as que a pessoa vê. Ausentes enquanto não chegam: ela veio da lista, ou acabou de ganhar atividades. */
  activities?: PublicationActivity[];
}

export interface PublicationCounts extends Record<PublicationStatus, number> {
  /** Nomes acompanhados pelo escritório. */
  searches: number;
}

/** Vizinhas na lista de onde a publicação foi aberta, inclusive depois de ela sair dessa lista. */
export interface PublicationNeighbors {
  /** Mais nova. */
  previousId: string | null;
  /** Mais antiga. */
  nextId: string | null;
}

/** Nome acompanhado nos diários oficiais. */
export interface PublicationSearch {
  id: string;
  personKind: 'PF' | 'PJ';
  name: string;
  homonymRisk: boolean;
  oabNumber: string | null;
  oabUf: string | null;
  cpf: string | null;
  scope: 'ALL' | 'ONE_STATE' | 'MANY_STATES';
  states: string[];
  /** Pode trazer quem já saiu do escritório. */
  recipientIds: string[];
  isActive: boolean;
  /** A busca do nome começa aqui, até 48 horas depois do cadastro. */
  activeFrom: string;
  /** Texto técnico da última falha: serve só para saber que ela houve. */
  lastError: string | null;
  lastErrorAt: string | null;
}

export interface PublicationSearches {
  items: PublicationSearch[];
  /** Nomes que o escritório pode acompanhar. */
  limit: number;
  /** Só os ativos. */
  used: number;
}

/** Leitura do Assistente guardada para uma publicação, na lista. */
export interface ListAnalysis {
  actLabel: string;
  actDescription: string;
  summary: string;
  deadline: { title: string; dueDate: string } | null;
}

/** Leitura completa do Assistente. */
export interface PublicationAnalysis {
  result: {
    summary: string;
    actDescription: string;
    /** Providência. */
    action: string;
    attention: string[];
    suggestions: PublicationSuggestion[];
  };
  notes: string[];
  /** Feita sozinha quando a publicação chegou. */
  automatic?: boolean;
  at?: string;
}
