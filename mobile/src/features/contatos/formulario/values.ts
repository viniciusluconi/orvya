import { contactSchema } from '@orvya/shared';
import { masks } from '@orvya/ui/masks';
import type { useForm } from '@/components/FormScreen';
import type { Address, Contact, ContactKind } from '../types';

/** Linha repetível, com uma chave própria: o campo em uso não troca de lugar quando outra linha sai. */
type Row<T> = T & { key: number };

type PhoneRow = Row<{ type: string; number: string; operator: string }>;
type EmailRow = Row<{ type: string; address: string }>;
type SiteRow = Row<{ url: string }>;
export type AddressRow = Row<Required<{ [K in keyof Address]: string }>>;

const TEXTS = [
  'name',
  'nickname',
  'code',
  'origin',
  'profession',
  'company',
  'economicActivity',
  'fatherName',
  'motherName',
  'birthplaceCity',
  'birthplaceCountry',
  'nationality',
  'contactPerson',
  'contactRole',
  'comments',
] as const;
export type TextName = (typeof TEXTS)[number];

/** Documentos com mais de um campo. Os nomes que terminam em `At` são datas puras. */
const GROUPS = {
  rg: ['number', 'issuer', 'issuedAt'],
  ctps: ['number', 'series', 'issuedAt', 'uf'],
  voter: ['number', 'zone', 'section'],
  cnh: ['number', 'category', 'expiresAt'],
  passport: ['number', 'type', 'issuer', 'authority', 'expiresAt'],
  reservist: ['number', 'kind', 'category'],
} as const;
export type DocumentGroup = keyof typeof GROUPS;
type Groups = { [G in DocumentGroup]: Record<(typeof GROUPS)[G][number], string> };

export interface ContactValues extends Record<TextName, string> {
  kind: ContactKind;
  isClient: boolean;
  treatment: string | null;
  gender: string | null;
  maritalStatus: string | null;
  birthDate: string | null;
  isDeceased: boolean;
  deathDate: string | null;
  simplesNacional: boolean;
  phones: PhoneRow[];
  emails: EmailRow[];
  websites: SiteRow[];
  addresses: AddressRow[];
  documents: Groups & Record<'cpf' | 'cnpj' | 'pis' | 'stateRegistration', string>;
  bankAccount: { type: 'CHECKING' | 'SAVINGS' | null } & Record<
    'bank' | 'agency' | 'account' | 'pix',
    string
  >;
}
export type ContactForm = ReturnType<typeof useForm<ContactValues>>;

let lastKey = 0;
const row = <T extends object>(values: T): Row<T> => ({ ...values, key: ++lastKey });

export const newPhone = (): PhoneRow => row({ type: 'MOBILE_BUSINESS', number: '', operator: '' });
export const newEmail = (): EmailRow => row({ type: 'BUSINESS', address: '' });
export const newSite = (): SiteRow => row({ url: '' });
export const newAddress = (): AddressRow =>
  row({
    type: 'BUSINESS',
    zipCode: '',
    street: '',
    number: '',
    district: '',
    complement: '',
    city: '',
    state: '',
    country: 'Brasil',
  });

/** O telefone e o e-mail são o que mais se preenche: a primeira linha de cada um já fica à espera. */
const orBlank = <T>(rows: T[], blank: () => T) => (rows.length ? rows : [blank()]);

/** As datas do cadastro vêm como meia-noite em UTC; no formulário elas são só o dia. */
const day = (value?: string | null) => value?.slice(0, 10) ?? null;

/** Valores do formulário: em branco, ou a ficha inteira, inclusive o que não aparece na tela. */
export function valuesOf(contact: Partial<Contact>): ContactValues {
  const { documents = {}, bankAccount } = contact;
  const texts = Object.fromEntries(TEXTS.map((name) => [name, contact[name] ?? ''])) as Record<
    TextName,
    string
  >;
  const groups = Object.fromEntries(
    Object.entries(GROUPS).map(([group, fields]) => {
      const values: Record<string, string | null | undefined> = documents[group as DocumentGroup] ?? {};
      return [
        group,
        Object.fromEntries(
          fields.map((field) => [field, (field.endsWith('At') ? day(values[field]) : values[field]) ?? '']),
        ),
      ];
    }),
  ) as Groups;
  return {
    ...texts,
    kind: contact.kind ?? 'PERSON',
    isClient: contact.isClient ?? false,
    treatment: contact.treatment || null,
    gender: contact.gender || null,
    maritalStatus: contact.maritalStatus || null,
    birthDate: day(contact.birthDate),
    isDeceased: contact.isDeceased ?? false,
    deathDate: day(contact.deathDate),
    simplesNacional: contact.simplesNacional ?? false,
    phones: orBlank(
      (contact.phones ?? []).map(({ type, number, operator }) =>
        row({ type: type ?? 'MOBILE_BUSINESS', number, operator: operator ?? '' }),
      ),
      newPhone,
    ),
    emails: orBlank(
      (contact.emails ?? []).map(({ type, address }) => row({ type: type ?? 'BUSINESS', address })),
      newEmail,
    ),
    websites: (contact.websites ?? []).map(({ url }) => row({ url })),
    addresses: (contact.addresses ?? []).map((address) =>
      row({ ...address, type: address.type ?? 'BUSINESS', complement: address.complement ?? '' }),
    ),
    documents: {
      ...groups,
      cpf: masks.cpf(documents.cpf ?? ''),
      cnpj: masks.cnpj(documents.cnpj ?? ''),
      pis: documents.pis ?? '',
      stateRegistration: documents.stateRegistration ?? '',
    },
    bankAccount: {
      type: bankAccount?.type ?? null,
      bank: bankAccount?.bank ?? '',
      agency: bankAccount?.agency ?? '',
      account: bankAccount?.account ?? '',
      pix: bankAccount?.pix ?? '',
    },
  };
}

const blank = (...values: string[]) => values.every((value) => !value.trim());

/** Linhas sem nada escrito não são enviadas: o servidor recusa um telefone ou um endereço em branco. */
const IS_BLANK = {
  phones: ({ number, operator }: PhoneRow) => blank(number, operator),
  emails: ({ address }: EmailRow) => blank(address),
  websites: ({ url }: SiteRow) => blank(url),
  addresses: ({ type: _type, country: _country, key: _key, ...typed }: AddressRow) =>
    blank(...Object.values(typed)),
};
type ListName = keyof typeof IS_BLANK;

const isBlank = <L extends ListName>(list: L, item: ContactValues[L][number]) =>
  (IS_BLANK[list] as (item: ContactValues[L][number]) => boolean)(item);

const filled = <L extends ListName>(values: ContactValues, list: L) =>
  (values[list] as ContactValues[L][number][]).filter((item) => !isBlank(list, item));

/** Erros de uma linha. Eles contam só as linhas enviadas, sem as que ficaram em branco. */
export function rowErrors<L extends ListName>(
  errors: Record<string, string>,
  values: ContactValues,
  list: L,
  item: ContactValues[L][number],
): Record<string, string> {
  const prefix = `${list}.${filled(values, list).indexOf(item)}.`;
  return Object.fromEntries(
    Object.entries(errors)
      .filter(([path]) => path.startsWith(prefix))
      .map(([path, message]) => [path.slice(prefix.length), message]),
  );
}

/** Campos da ficha que o servidor controla: não voltam no envio. */
const READ_ONLY = [
  'id',
  'tenantId',
  'photoKey',
  'createdById',
  'createdByName',
  'createdAt',
  'updatedAt',
  'deletedAt',
  'messagesOptOutAt',
  'notificationsCount',
  'tagIds',
  'tags',
  'canEdit',
  'canDelete',
];

/** Cadastro antigo de pessoa jurídica com CPF gravado: só nele o campo aparece, para poder ser corrigido. */
export const companyWithCpf = (saved?: Contact) => saved?.kind === 'COMPANY' && !!saved.documents.cpf;

/**
 * Confere com as regras do web e monta o envio. O PUT troca a ficha inteira: por isso vai tudo, inclusive um campo novo do
 * servidor que esta versão do app ainda não conhece, e os documentos em que ninguém mexeu voltam como vieram.
 */
export function checkContact(
  values: ContactValues,
  saved?: Contact,
): { errors: Record<string, string>; body?: Record<string, unknown> } {
  // O CPF digitado antes de mudar para pessoa jurídica não tem campo na tela: ficaria gravado sem aparecer em lugar nenhum
  // ou, incompleto, impediria de salvar sem dizer onde.
  const dropCpf = values.kind === 'COMPANY' && !companyWithCpf(saved);
  const parsed = contactSchema.safeParse({
    ...values,
    documents: { ...values.documents, cpf: dropCpf ? null : values.documents.cpf },
    phones: filled(values, 'phones'),
    emails: filled(values, 'emails'),
    websites: filled(values, 'websites'),
    addresses: filled(values, 'addresses'),
  });
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const { path, message } of parsed.error.issues) errors[path.join('.')] ??= message;
    return { errors };
  }
  if (!saved) return { errors: {}, body: parsed.data };
  const kept = Object.fromEntries(Object.entries(saved).filter(([name]) => !READ_ONLY.includes(name)));
  const untouched =
    values.kind === saved.kind &&
    JSON.stringify(values.documents) === JSON.stringify(valuesOf(saved).documents);
  return {
    errors: {},
    body: {
      ...kept,
      ...parsed.data,
      documents: untouched ? saved.documents : { ...saved.documents, ...parsed.data.documents },
    },
  };
}

/** Partes do formulário que podem ter erro, na ordem da tela. */
const PARTS: [path: string, label: string][] = [
  ['name', 'Nome'],
  ['documents.cpf', 'CPF'],
  ['documents.cnpj', 'CNPJ'],
  ['documents.rg', 'Emissão do RG'],
  ['birthDate', 'Nascimento'],
  ['phones', 'Telefones'],
  ['emails', 'E-mails'],
  ['websites', 'Sites'],
  ['addresses', 'Endereços'],
  ['deathDate', 'Data do óbito'],
  ['documents', 'Outros documentos'],
  ['bankAccount', 'Conta bancária'],
  ['comments', 'Comentários'],
];
const partOf = (path: string) => PARTS.findIndex(([part]) => path === part || path.startsWith(`${part}.`));

/** Nomes do que tem erro, para o aviso no alto da tela. */
export function invalidLabels(errors: Record<string, string>, kind: ContactKind): string[] {
  const parts = [...new Set(Object.keys(errors).map(partOf))].sort((a, b) => a - b);
  return parts.map((index) => {
    if (index < 0) return 'Dados complementares';
    const [path, label] = PARTS[index];
    return path === 'name' && kind === 'COMPANY' ? 'Empresa' : label;
  });
}
