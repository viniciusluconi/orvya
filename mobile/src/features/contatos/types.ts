import type { TagRef } from '@/features/etiquetas/Tags';
import type { CursorPage } from '@/lib/lists';

export type ContactKind = 'PERSON' | 'COMPANY';

export interface Phone {
  type?: string;
  /** Como foi escrito no cadastro, com ou sem máscara. */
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

type Texts<K extends string> = Partial<Record<K, string | null>> | null;

/** Documentos do cadastro. CPF e CNPJ vêm só com os dígitos; as datas daqui já são 'AAAA-MM-DD'. */
export interface ContactDocuments {
  cpf?: string | null;
  cnpj?: string | null;
  rg?: Texts<'number' | 'issuedAt' | 'issuer'>;
  ctps?: Texts<'number' | 'series' | 'issuedAt' | 'uf'>;
  pis?: string | null;
  voter?: Texts<'number' | 'zone' | 'section'>;
  cnh?: Texts<'number' | 'category' | 'expiresAt'>;
  passport?: Texts<'number' | 'type' | 'issuer' | 'authority' | 'expiresAt'>;
  reservist?: Texts<'number' | 'kind' | 'category'>;
  stateRegistration?: string | null;
}

/** Item de GET /contacts. */
export interface ContactListItem {
  id: string;
  kind: ContactKind;
  isClient: boolean;
  name: string;
  nickname: string | null;
  phones: Phone[];
  emails: Email[];
  documents: ContactDocuments;
  tags: TagRef[];
  canEdit: boolean;
  canDelete: boolean;
}

export interface ContactsPage extends CursorPage<ContactListItem> {
  total: number;
  /** Contatos do escritório, sem os filtros. */
  totalAll: number;
}

/** Ficha completa: GET /contacts/{id}. */
export interface Contact extends ContactListItem {
  code: string | null;
  origin: string | null;
  treatment: string | null;
  /** Data pura, que o servidor manda como meia-noite em UTC. */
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
  bankAccount:
    | ({ type?: 'CHECKING' | 'SAVINGS' | null } & Partial<
        Record<'bank' | 'agency' | 'account' | 'pix', string | null>
      >)
    | null;
  tagIds: string[];
  createdAt: string;
  updatedAt: string;
  createdByName: string | null;
}

/** Quantidades das seções. As de dinheiro vêm vazias para quem não tem o acesso. */
export interface ContactSummary {
  counts: {
    documents: number;
    consultations: number;
    matters: number;
    expenses: number | null;
    honoraries: number | null;
    notifications: number;
  };
}

/** Aviso automático por e-mail ao cliente. */
export interface ContactNotification {
  id: string;
  type: string;
  email: string;
  lastSentAt: string | null;
  /** `false`: o próprio cliente se descadastrou. */
  isActive: boolean;
}

export interface DuplicateMatch {
  id: string;
  name: string;
  matches: ('document' | 'email' | 'phone')[];
}
