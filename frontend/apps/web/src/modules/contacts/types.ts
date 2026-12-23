import type { TagRef } from '../tags/api';
import { CONTACT_EMAIL_TYPE_LABEL, CONTACT_PHONE_TYPE_LABEL, formatCpfCnpj } from '@orvya/shared';

// Tipos e utilitários do módulo Contatos (web).

export interface Phone {
  type?: string;
  number: string;
  operator?: string | null;
}
export interface Email {
  type?: string;
  address: string;
}
export interface Address {
  type?: string;
  zipCode: string;
  street: string;
  number: string;
  district: string;
  complement?: string | null;
  city: string;
  state: string;
  country: string;
}
export interface ContactDocuments {
  cpf?: string | null;
  cnpj?: string | null;
  rg?: { number?: string | null; issuedAt?: string | null; issuer?: string | null } | null;
  ctps?: {
    number?: string | null;
    series?: string | null;
    issuedAt?: string | null;
    uf?: string | null;
  } | null;
  pis?: string | null;
  voter?: { number?: string | null; zone?: string | null; section?: string | null } | null;
  cnh?: { number?: string | null; category?: string | null; expiresAt?: string | null } | null;
  passport?: {
    number?: string | null;
    type?: string | null;
    issuer?: string | null;
    authority?: string | null;
    expiresAt?: string | null;
  } | null;
  reservist?: { number?: string | null; kind?: string | null; category?: string | null } | null;
  /** Inscrição estadual (pessoa jurídica). */
  stateRegistration?: string | null;
}

export interface ContactListItem {
  /** Etiquetas do escritório aplicadas ao contato. */
  tags?: TagRef[];
  canEdit?: boolean;
  canDelete?: boolean;
  id: string;
  kind: 'PERSON' | 'COMPANY';
  isClient: boolean;
  name: string;
  nickname: string | null;
  phones: Phone[];
  emails: Email[];
  documents: ContactDocuments;
  createdAt: string;
  notificationsCount: number;
}

export interface Contact extends ContactListItem {
  code: string | null;
  origin: string | null;
  treatment: string | null;
  birthDate: string | null;
  deathDate: string | null;
  isDeceased: boolean;
  gender: string | null;
  maritalStatus: string | null;
  profession: string | null;
  company: string | null;
  economicActivity: string | null;
  fatherName: string | null;
  motherName: string | null;
  birthplaceCity: string | null;
  birthplaceCountry: string | null;
  nationality: string | null;
  contactPerson: string | null;
  contactRole: string | null;
  simplesNacional: boolean;
  comments: string | null;
  websites: { url: string }[];
  addresses: Address[];
  bankAccount: {
    type?: 'CHECKING' | 'SAVINGS' | null;
    bank?: string | null;
    agency?: string | null;
    account?: string | null;
    pix?: string | null;
  } | null;
  createdByName: string | null;
  updatedAt?: string;
  canEdit: boolean;
  canDelete: boolean;
}

export interface ContactsPage {
  items: ContactListItem[];
  nextCursor: string | null;
  total: number;
  totalAll: number;
}

export interface ContactSummary {
  counts: {
    documents: number;
    consultations: number;
    matters: number;
    activeMatters: number;
    expenses: number | null;
    honoraries: number | null;
    notifications: number;
  };
  expenses: { advanced: string; used: string; balance: string } | null;
  honoraries: { gross: string; billedReceived: string; toBill: string } | null;
}

export const phoneLabel = (p?: Phone) =>
  p
    ? `${p.number}${p.type ? ` · ${CONTACT_PHONE_TYPE_LABEL[p.type as keyof typeof CONTACT_PHONE_TYPE_LABEL] ?? p.type}` : ''}`
    : '';
export const emailTypeLabel = (t?: string) =>
  t ? (CONTACT_EMAIL_TYPE_LABEL[t as keyof typeof CONTACT_EMAIL_TYPE_LABEL] ?? t) : '';
export const docLabel = (d?: ContactDocuments | null) =>
  d?.cpf ? formatCpfCnpj(d.cpf) : d?.cnpj ? formatCpfCnpj(d.cnpj) : '';
export const addressLabel = (a: Address) =>
  [
    `${a.street}${a.number ? `, ${a.number}` : ''}${a.complement ? ` - ${a.complement}` : ''}`,
    a.district,
    `${a.city}${a.state ? `/${a.state}` : ''}`,
    a.zipCode ? `CEP ${a.zipCode}` : '',
    a.country && a.country !== 'Brasil' ? a.country : '',
  ]
    .filter(Boolean)
    .join(' · ');

export const CONTACT_TABS = [
  'data',
  'documents',
  'consultations',
  'matters',
  'expenses',
  'honoraries',
  'charges',
  'notifications',
  'messages',
  'comments',
  'signatures',
  'history',
] as const;
export type ContactTab = (typeof CONTACT_TABS)[number];
