import type { SignatureFieldTypeValue, SignatureEnvelopeStatusValue } from '@orvya/shared';

export interface SignatureField {
  id?: string;
  signerId: string;
  type: SignatureFieldTypeValue;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  required: boolean;
  label: string | null;
}
export interface Signer {
  id: string;
  name: string;
  email: string | null;
  cpf: string | null;
  delivery: 'EMAIL' | 'LINK';
  group: number;
  requireEmailCode: boolean;
  requireIdPhotos: boolean;
  status: string;
  signedAt: string | null;
  viewedAt: string | null;
  invitedAt: string | null;
  refusalReason: string | null;
}
/** Documento do envelope, na ordem em que as páginas são lidas; cada um tem a sua via assinada. */
export interface EnvelopeDocument {
  position: number;
  title: string;
  documentId: string;
  signedDocumentId: string | null;
  publicCode: string;
  pages: number;
}
export interface Envelope {
  id: string;
  title: string;
  message: string | null;
  documentId: string;
  documents: EnvelopeDocument[];
  status: SignatureEnvelopeStatusValue;
  sequential: boolean;
  activeGroup: number | null;
  expiresInDays: number;
  expiresAt: string | null;
  publicCode: string;
  signers: Signer[];
  fields: SignatureField[];
  fieldsVersion: number;
  pages: { w: number; h: number }[];
  canManage: boolean;
  createdAt: string;
  sentAt: string | null;
  completedAt: string | null;
  sealStatus: string | null;
  sealInfo: { level: string; holder: string; isTest: boolean } | null;
  lastError: string | null;
  cancelReason: string | null;
  refusedReason: string | null;
  artifacts: { kind: string; position: number; sha256: string; sizeBytes: number }[];
  chainIntact?: boolean;
  evidences?: { id: string; seq: number; text: string; occurredAt: string; hash: string }[];
}
