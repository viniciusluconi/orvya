import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { formatCpfCnpj, officeSchema, onlyDigits } from '@orvya/shared';
import { masks } from '@orvya/ui/masks';
import { api } from '@/lib/api';

export type AddressField =
  'zipCode' | 'street' | 'number' | 'district' | 'complement' | 'city' | 'state' | 'country';

/** Dados do escritório (GET /office): os que a tela mostra. */
export interface Office {
  id: string;
  name: string;
  /** Só os algarismos. */
  document: string | null;
  oabNumber: string | null;
  ccm: string | null;
  email: string | null;
  /** Como foi digitado, com a máscara. */
  phone: string | null;
  website: string | null;
  address: Partial<Record<AddressField, string | null>> | null;
  practiceAreas: string[] | null;
  deadlineRecessSuspension: boolean;
  consultationWaitDays: number;
}

export const officeQuery = queryOptions({
  queryKey: ['office', 'details'],
  queryFn: ({ signal }) => api.get<Office>('/office', undefined, { signal }),
});

export const documentText = (office: Pick<Office, 'document'>) =>
  office.document ? formatCpfCnpj(office.document) : null;

/** "Rua das Flores, 100 - Sala 3 · Centro · São Paulo/SP · CEP 01000-000" */
export function addressText(address: Office['address']): string | null {
  if (!address?.street) return null;
  const { street, number, complement, district, city, state, zipCode } = address;
  return [
    `${street}${number ? `, ${number}` : ''}${complement ? ` - ${complement}` : ''}`,
    district,
    [city, state].filter(Boolean).join('/'),
    zipCode && `CEP ${zipCode}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Ligação para o número brasileiro do escritório; sem DDD, disca como foi digitado. */
export function phoneLink(phone: string): string {
  const digits = onlyDigits(phone);
  return `tel:${digits.length === 10 || digits.length === 11 ? '+55' : ''}${digits}`;
}

/** Endereço que abre no navegador, mesmo quando o site foi digitado sem "https://". */
export const siteLink = (website: string) =>
  /^https?:\/\//i.test(website) ? website : `https://${website.trim()}`;

// ---------------------------------------------------------------- formulário

/** Campos do formulário, com os nomes da API para as recusas dela caírem no lugar certo. */
export interface OfficeValues {
  name: string;
  document: string;
  oabNumber: string;
  ccm: string;
  phone: string;
  email: string;
  website: string;
  /** Áreas separadas por vírgula. */
  practiceAreas: string;
  deadlineRecessSuspension: boolean;
  consultationWaitDays: string;
  address: Record<AddressField, string>;
}

export const OFFICE_LABELS: Record<string, string> = {
  name: 'Nome',
  document: 'CPF/CNPJ',
  oabNumber: 'OAB',
  ccm: 'CCM',
  phone: 'Telefone',
  email: 'Email',
  website: 'Site',
  practiceAreas: 'Área de atuação',
  consultationWaitDays: 'Atendimento aguardando o cliente',
  'address.zipCode': 'CEP',
  'address.street': 'Rua',
  'address.number': 'Número',
  'address.district': 'Bairro',
  'address.complement': 'Complemento',
  'address.city': 'Cidade',
  'address.state': 'Estado',
  'address.country': 'País',
};

export function officeValues(office: Office): OfficeValues {
  const address = office.address ?? {};
  return {
    name: office.name,
    document: masks.cpfCnpj(office.document ?? ''),
    oabNumber: office.oabNumber ?? '',
    ccm: office.ccm ?? '',
    phone: office.phone ?? '',
    email: office.email ?? '',
    website: office.website ?? '',
    practiceAreas: (office.practiceAreas ?? []).join(', '),
    deadlineRecessSuspension: office.deadlineRecessSuspension,
    consultationWaitDays: String(office.consultationWaitDays),
    address: {
      zipCode: address.zipCode ?? '',
      street: address.street ?? '',
      number: address.number ?? '',
      district: address.district ?? '',
      complement: address.complement ?? '',
      city: address.city ?? '',
      state: address.state ?? '',
      country: address.country ?? 'Brasil',
    },
  };
}

const WAIT_DAYS = 'Informe de 1 a 90 dias';

/** O esquema do web não traz os dois campos de prazos: sem eles aqui, o envio os perderia. */
const schema = officeSchema.extend({
  practiceAreas: z.array(z.string()).max(30, 'Informe até 30 áreas'),
  deadlineRecessSuspension: z.boolean(),
  consultationWaitDays: z.number(WAIT_DAYS).int(WAIT_DAYS).min(1, WAIT_DAYS).max(90, WAIT_DAYS),
});

/**
 * Confere e monta o corpo do PUT /office, que troca tudo: um campo que faltasse seria apagado. O endereço vai vazio só
 * quando nada foi preenchido além do país; do contrário, o servidor exige todas as partes, menos o complemento.
 */
export function parseOffice(values: OfficeValues) {
  const { address, practiceAreas, consultationWaitDays, ...fields } = values;
  const { country: _country, ...parts } = address;
  const hasAddress = Object.values(parts).some((part) => part.trim());
  return schema.safeParse({
    ...fields,
    address: hasAddress ? { type: 'BUSINESS', ...address } : null,
    practiceAreas: practiceAreas
      .split(',')
      .map((area) => area.trim())
      .filter(Boolean),
    consultationWaitDays: Number(consultationWaitDays),
  });
}
