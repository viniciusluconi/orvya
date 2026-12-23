/** Formato das respostas do servidor para o Assistente. No código da API ele se chama `captain`. */

export type AssistantFeature =
  'editor' | 'publications' | 'matters' | 'copilot' | 'knowledge' | 'research' | 'triage';

/** Créditos do escritório no mês. `low` a partir de 20% do total; `blocked` quando acabaram. */
export interface AssistantCredits {
  total: number;
  used: number;
  left: number;
  low: boolean;
  blocked: boolean;
}

/** GET /captain/status. Sem o Assistente no escritório, só `available` vem. */
export interface StatusResponse {
  available: boolean;
  ready?: boolean;
  canUse?: boolean;
  features?: Record<AssistantFeature, boolean>;
  credits?: AssistantCredits;
  reason?: string | null;
}

/** Registros que a pessoa cita com @. */
export type MentionType = 'matter' | 'contact' | 'activity' | 'document' | 'publication';

export interface Mention {
  type: MentionType;
  id: string;
  label: string;
  sublabel?: string | null;
}

/** Habilidade: instrução pronta para uma tarefa do dia a dia do escritório. */
export interface Skill {
  id: string;
  label: string;
  group: string;
  description: string;
  /** Tipo de registro que ela pede. */
  mention: MentionType | null;
  placeholder: string;
}

export interface ChatConfig {
  status: StatusResponse;
  skills: Skill[];
  mentionTypes: MentionType[];
}

export interface Chat {
  id: string;
  title: string;
  pinned: boolean;
  lastMessageAt: string | null;
  createdAt: string | null;
}

export type ApprovalState = 'requested' | 'done' | 'failed' | 'denied' | 'skipped' | 'expired';

export interface Change {
  label: string;
  /** Só existe na edição de um registro. */
  before: string | null;
  after: string | null;
}

/** Alteração que o Assistente quer fazer. Nada é gravado sem a autorização da pessoa. */
export interface Approval {
  state: ApprovalState;
  runId?: string;
  /** Chega só com a resposta gravada: antes dela não há como responder. */
  callId?: string;
  title: string;
  item?: string | null;
  changes: Change[];
  warning?: string | null;
  /** Exclusão. */
  danger?: boolean;
  result?: { label: string | null; href: string | null };
  error?: string | null;
}

export interface TextPart {
  type: 'text';
  text: string;
}

/** Consulta ou alteração. `summary` vazio: ainda não terminou. */
export interface ToolPart {
  type: 'tool';
  name: string;
  label: string;
  summary: string | null;
  approval?: Approval;
}

export interface AttachmentPart {
  type: 'attachment';
  name: string;
  mime: string;
  size: number;
  /** Arquivo ainda no aparelho, para a miniatura. O servidor não devolve o que foi enviado. */
  uri?: string;
}

export type Part = TextPart | ToolPart | AttachmentPart;

export type ActivityKind = 'DEADLINE' | 'TASK' | 'HEARING' | 'EVENT';

export interface ActivityProposal {
  type: ActivityKind;
  title: string;
  /** Item da tabela de títulos do escritório; ausente quando o tipo não tem títulos cadastrados. */
  titleItemId?: string;
  /** Data pura ('AAAA-MM-DD'). */
  date: string;
  time: string | null;
  matterId: string | null;
  matterTitle: string | null;
  description: string | null;
  responsible?: { id: string; name?: string; label: string; kind: 'USER' | 'TEAM' } | null;
}

export interface ProposalFile {
  /** Endereço assinado do arquivo, válido enquanto a conversa existir. */
  id: string;
  name: string;
  mime: string;
  format: 'PDF' | 'DOCX';
  size: number;
  /** Documento do Orvya em que o arquivo foi salvo. */
  documentId: string | null;
}

interface RecordLinks {
  matterId: string | null;
  matterTitle: string | null;
  contactId: string | null;
  contactName: string | null;
}

export interface FileProposal extends RecordLinks {
  type: 'FILE';
  title: string;
  source?: { kind?: 'PIECE' | 'TEMPLATE' | 'CHARGES' | 'SIGNATURES' } | null;
  files: ProposalFile[];
}

/** Minuta em texto: só existe em conversas antigas. */
export interface DraftProposal extends RecordLinks {
  type: 'DOCUMENT';
  title: string;
  /** Texto em Markdown. */
  content: string;
  blankTemplate?: boolean;
}

export type Proposal = ActivityProposal | FileProposal | DraftProposal;

export interface Message {
  id: string;
  role: 'USER' | 'ASSISTANT';
  content: string;
  parts: Part[];
  mentions: Mention[];
  skill: string | null;
  proposals: Proposal[];
  /** `STREAMING` só existe enquanto a resposta chega; nunca é gravado. */
  status: 'OK' | 'FAILED' | 'STOPPED' | 'STREAMING';
  /** Texto cru do servidor: pode citar o fornecedor, e por isso nunca aparece na tela. */
  error: string | null;
  /** Motivo da falha, já com o texto do app. Só existe na tela que recebeu a resposta. */
  failure?: string;
  createdAt: string | null;
  /** O servidor ainda está escrevendo esta resposta. */
  live?: boolean;
}

export interface Conversation {
  chat: Chat;
  messages: Message[];
}

/** Página do web equivalente à tela de onde a pessoa veio: diz ao servidor de que registro é o pedido. */
export interface PageContext {
  path: string;
  full?: boolean;
}

export interface SendBody {
  chatId: string | null;
  content?: string;
  mentions?: { type: MentionType; id: string }[];
  skill?: string | null;
  attachments?: { name: string; type: string; data: string }[];
  regenerate?: boolean;
  deep?: boolean;
  page?: PageContext;
}

export interface Decision {
  callId: string;
  approved: boolean;
}
