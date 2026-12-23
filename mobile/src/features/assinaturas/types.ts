export type EnvelopeStatus =
  'created' | 'sent' | 'delivered' | 'correct' | 'completed' | 'declined' | 'voided' | 'expired';
export type RecipientType = 'signer' | 'in_person_signer' | 'viewer' | 'cc';
export type Channel = 'email' | 'whatsapp' | 'sms';
export type AuthMethod = 'link' | 'signature' | 'email' | 'sms' | 'whatsapp' | 'document' | 'selfie';
/** Arquivos de um envelope concluído. */
export type EnvelopeFileKind = 'signed' | 'original' | 'certificate' | 'package';

/** Recorte da lista (`folder` da API); na tela, a situação. */
export type Situation = 'progress' | 'expiring' | 'completed' | 'drafts' | 'closed' | 'deleted';

/** Conta de assinaturas do escritório (GET /odsign/connection); só os campos que o app usa. */
export interface SignatureConnection {
  /** Enviar, anular e baixar funcionam. */
  connected: boolean;
  /** Vazio quando o escritório nunca ativou a assinatura digital. */
  status: 'ACTIVE' | 'RECONNECT_REQUIRED' | 'ACCOUNT_INACTIVE' | 'REVOKED' | null;
  lastSyncAt: string | null;
  /** Conta em preparação, criada junto com o escritório. */
  provision?: { status: 'PENDING' | 'EMAIL_TAKEN' | 'FAILED' } | null;
}

export type SituationCounts = Record<Situation | 'all', number> & {
  /** Avisos de envelopes que a pessoa ainda não abriu. */
  unseen: number;
};

/** Item de GET /odsign/envelopes. */
export interface EnvelopeItem {
  id: string;
  subject: string;
  status: EnvelopeStatus;
  statusLabel: string;
  /** 0 a 100. */
  progress: number;
  /** Nome de quem está na vez; `me` é o próprio remetente. Vazio fora de curso. */
  waitingFor: string | null;
  /** Nomes separados por vírgula. */
  recipientsText: string;
  senderName: string | null;
  origin: 'ORVYA' | 'ODSIGN';
  createdBy: { id: string; name: string | null } | null;
  contact: { id: string; name: string } | null;
  matter: { id: string; title: string; cnjNumber: string | null } | null;
  /** Ligado a um processo que esta pessoa não pode ver. */
  matterRestricted: boolean;
  /** Cópia assinada guardada em Documentos; pode ter sido excluída depois. */
  signedDocumentId: string | null;
  expiresAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  deletedAt: string | null;
  deletedBy: { id: string; name: string | null } | null;
}

export interface EnvelopeRecipient {
  id: number | null;
  type: RecipientType;
  typeLabel: string;
  roleName: string | null;
  name: string;
  email: string | null;
  /** Só algarismos, com o código do país. */
  phone: string | null;
  channel: Channel | null;
  authMethod: AuthMethod | null;
  authLabel: string | null;
  requireTaxId: boolean | null;
  taxId: string | null;
  hasAccessCode: boolean;
  whatsappAuth: boolean;
  smsAuth: boolean;
  privateMessage: string | null;
  routingOrder: number;
  status: string | null;
  statusLabel: string | null;
  /** É a vez desta pessoa. */
  current: boolean;
  sentAt: string | null;
  deliveredAt: string | null;
  signedAt: string | null;
  declinedAt: string | null;
  declineReason: string | null;
  contact: { id: string; name: string } | null;
}

/** Carimbo do tempo e selo emitidos na conclusão. */
export interface Proof {
  status: 'pending' | 'issued' | 'failed' | null;
  issued: boolean;
  issuedAt: string | null;
}

/** GET /odsign/envelopes/{id}: abrir confere a situação no serviço e conta como ver os avisos do envelope. */
export interface EnvelopeDetail extends EnvelopeItem {
  message: string | null;
  signingOrder: boolean;
  currentRoutingOrder: number;
  sender: { name: string | null; email: string | null };
  voidReason: string | null;
  reminders: { enabled: boolean; delayDays: number | null; frequencyDays: number | null };
  expiration: { enabled: boolean; afterDays: number | null; warnDays: number | null };
  hasCertificate: boolean;
  proofs: { timestamp: Proof | null; seal: Proof | null; package: boolean };
  createdAt: string | null;
  sentAt: string | null;
  voidedAt: string | null;
  declinedAt: string | null;
  documents: { id: number | null; name: string; pages: number | null; size: number | null }[];
  recipients: EnvelopeRecipient[];
  signedDocument: { id: string; description: string; fileName: string | null } | null;
  /** O serviço não respondeu: estes são os últimos dados guardados. */
  stale: boolean;
  staleReason: string | null;
  /** O envelope não existe mais no serviço: só dá para tirá-lo da lista. */
  missing: boolean;
  lastSyncedAt: string | null;
  /** Só na resposta do reenvio. */
  notice?: string;
}

/** Evento da trilha do envelope, em ordem cronológica. */
export interface EnvelopeEvent {
  id: number | null;
  action: string | null;
  actionLabel: string | null;
  description: string | null;
  actorName: string | null;
  actorEmail: string | null;
  source: 'web' | 'api' | 'sistema' | null;
  createdAt: string | null;
}
