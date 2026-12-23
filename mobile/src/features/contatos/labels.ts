import { CONTACT_EMAIL_TYPE_LABEL, CONTACT_PHONE_TYPE_LABEL, formatCpfCnpj } from '@orvya/shared';
import type { Address, ContactDocuments, ContactKind, DuplicateMatch, Email, Phone } from './types';

/** Nome de um código conhecido; um código novo do servidor aparece como veio. */
export const labelOf = (labels: Record<string, string>, code?: string | null) =>
  code ? (labels[code] ?? code) : null;

/** Partes preenchidas, separadas por ponto. */
export const joined = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ');

/** O mesmo texto para o VoiceOver, que leria o ponto entre as partes em voz alta. */
export const spoken = (text: string) => text.replaceAll(' · ', ', ');

export const KIND_LABEL: Record<ContactKind, string> = {
  PERSON: 'Pessoa física',
  COMPANY: 'Pessoa jurídica',
};

export const GENDER_LABEL: Record<string, string> = {
  F: 'Feminino',
  M: 'Masculino',
  O: 'Outro / prefiro não informar',
};

export const phoneType = ({ type }: Phone) => labelOf(CONTACT_PHONE_TYPE_LABEL, type);
export const emailType = ({ type }: Email) => labelOf(CONTACT_EMAIL_TYPE_LABEL, type);

/** CPF ou, na falta dele, o CNPJ, com a pontuação. */
export const documentLabel = (documents?: ContactDocuments | null) =>
  formatCpfCnpj(documents?.cpf || documents?.cnpj || '');

/** "Rua, 123 - ap. 12 · Bairro · Cidade/UF · CEP 00000-000", com o país só quando não é o Brasil. */
export const addressLabel = (address: Address) =>
  joined(
    `${address.street}${address.number ? `, ${address.number}` : ''}${address.complement ? ` - ${address.complement}` : ''}`,
    address.district,
    `${address.city}${address.state ? `/${address.state}` : ''}`,
    address.zipCode && `CEP ${address.zipCode}`,
    address.country !== 'Brasil' && address.country,
  );

const MATCH_LABEL: Record<DuplicateMatch['matches'][number], string> = {
  document: 'o mesmo CPF/CNPJ',
  email: 'o mesmo e-mail',
  phone: 'o mesmo telefone',
};

/** "o mesmo CPF/CNPJ e o mesmo e-mail" */
export function matchText(matches: DuplicateMatch['matches']): string {
  const parts = matches.map((match) => MATCH_LABEL[match]);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} e ${parts.at(-1)}` : (parts[0] ?? '');
}
