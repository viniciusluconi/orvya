import { CONTACT_TREATMENT_LABEL, MARITAL_STATUS_LABEL } from '@orvya/shared';
import * as Clipboard from 'expo-clipboard';
import type { ReactNode } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { IconButton } from '@/components/Button';
import { Details, type Detail } from '@/components/Card';
import { FormSection } from '@/components/FormScreen';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { date } from '@/lib/format';
import { openExternalLink } from '@/lib/links';
import { colors, space } from '@/theme';
import {
  addressLabel,
  documentLabel,
  emailType,
  GENDER_LABEL,
  joined,
  labelOf,
  phoneType,
  spoken,
} from './labels';
import type { Contact, ContactListItem } from './types';
import { useContactActions } from './useContactActions';

/** Dados do cadastro, na ordem do formulário e do web. */
export function ContactData({ contact }: { contact: Contact }) {
  const person = contact.kind === 'PERSON';
  // Identificação e contato aparecem inteiros, e o "—" mostra o que falta; as outras, só com o que está preenchido.
  const optional = [
    { title: 'Dados complementares', items: person ? additional(contact) : [] },
    { title: 'Outros documentos', items: person ? otherDocuments(contact) : [] },
    { title: 'Conta bancária', items: bank(contact) },
  ]
    .map((section) => ({ ...section, items: section.items.filter((item) => item.value) }))
    .filter((section) => section.items.length > 0);
  return (
    <View style={styles.sections}>
      <FormSection title="Identificação">
        <Details items={person ? personIdentity(contact) : companyIdentity(contact)} />
      </FormSection>
      <FormSection title="Contato">
        <ContactChannels contact={contact} />
      </FormSection>
      {optional.map(({ title, items }) => (
        <FormSection key={title} title={title}>
          <Details items={items} />
        </FormSection>
      ))}
      {!!contact.comments && (
        <FormSection title="Comentários">
          <Text selectable>{contact.comments}</Text>
        </FormSection>
      )}
    </View>
  );
}

const copyable = (value: string | null | undefined, label: string) =>
  value ? <Copyable value={value} label={label} /> : null;

const issued = (day?: string | null) => day && `emissão ${date(day)}`;
const expires = (day?: string | null) => day && `vence em ${date(day)}`;

function personIdentity(contact: Contact): Detail[] {
  const { rg, cpf, cnpj } = contact.documents;
  const document = cnpj && !cpf ? 'CNPJ' : 'CPF';
  return [
    { label: 'Apelido', value: contact.nickname },
    { label: document, value: copyable(documentLabel(contact.documents), document) },
    { label: 'RG', value: copyable(joined(rg?.number, rg?.issuer, issued(rg?.issuedAt)), 'RG') },
    { label: 'Nascimento', value: date(contact.birthDate) },
    { label: 'Tratamento', value: labelOf(CONTACT_TREATMENT_LABEL, contact.treatment) },
    { label: 'Gênero', value: labelOf(GENDER_LABEL, contact.gender) },
    { label: 'Estado civil', value: labelOf(MARITAL_STATUS_LABEL, contact.maritalStatus) },
  ];
}

const companyIdentity = (contact: Contact): Detail[] => [
  { label: 'Nome fantasia', value: contact.nickname },
  { label: 'CNPJ', value: copyable(documentLabel(contact.documents), 'CNPJ') },
  { label: 'Inscrição estadual', value: contact.documents.stateRegistration },
  { label: 'Atividade econômica', value: contact.economicActivity },
  { label: 'Código', value: contact.code },
  { label: 'Origem', value: contact.origin },
  { label: 'Simples Nacional', value: contact.simplesNacional ? 'Sim' : 'Não' },
];

const additional = (contact: Contact): Detail[] => [
  { label: 'Nome do pai', value: contact.fatherName },
  { label: 'Nome da mãe', value: contact.motherName },
  { label: 'Nacionalidade', value: contact.nationality },
  { label: 'Naturalidade', value: joined(contact.birthplaceCity, contact.birthplaceCountry) },
  { label: 'Origem', value: contact.origin },
  { label: 'Empresa', value: contact.company },
  { label: 'Profissão', value: contact.profession },
  { label: 'Atividade econômica', value: contact.economicActivity },
  { label: 'Código', value: contact.code },
  {
    label: 'Contato falecido?',
    value: contact.isDeceased && `Sim${contact.deathDate ? ` — óbito em ${date(contact.deathDate)}` : ''}`,
  },
];

const otherDocuments = ({ documents }: Contact): Detail[] => {
  const { ctps, voter, pis, cnh, reservist, passport } = documents;
  return [
    {
      label: 'CTPS',
      value: joined(ctps?.number, ctps?.series && `série ${ctps.series}`, ctps?.uf, issued(ctps?.issuedAt)),
    },
    {
      label: 'Título de eleitor',
      value: joined(
        voter?.number,
        voter?.zone && `zona ${voter.zone}`,
        voter?.section && `seção ${voter.section}`,
      ),
    },
    { label: 'PIS', value: pis },
    {
      label: 'CNH',
      value: joined(cnh?.number, cnh?.category && `categoria ${cnh.category}`, expires(cnh?.expiresAt)),
    },
    {
      label: 'Certidão de reservista',
      value: joined(reservist?.number, reservist?.kind, reservist?.category),
    },
    {
      label: 'Passaporte',
      value: joined(
        passport?.number,
        passport?.type,
        passport?.issuer,
        passport?.authority,
        expires(passport?.expiresAt),
      ),
    },
  ];
};

const ACCOUNT_TYPE = { CHECKING: 'Conta corrente', SAVINGS: 'Conta poupança' };

const bank = ({ bankAccount }: Contact): Detail[] => [
  { label: 'Tipo', value: labelOf(ACCOUNT_TYPE, bankAccount?.type) },
  { label: 'Banco', value: bankAccount?.bank },
  { label: 'Agência', value: bankAccount?.agency },
  { label: 'Conta', value: copyable(bankAccount?.account, 'Conta') },
  { label: 'Chave PIX', value: copyable(bankAccount?.pix, 'Chave PIX') },
];

/** Telefones, e-mails, sites e endereços, cada um com a ação que leva a ele. */
function ContactChannels({ contact }: { contact: Contact }) {
  const toast = useToast();
  const { phones, emails, websites, addresses } = contact;
  const visit = (url: string, failure: string) =>
    void openExternalLink(url).catch(() => toast.error(failure));
  return (
    <Details
      items={[
        { label: 'Pessoa de contato', value: contact.contactPerson, hidden: contact.kind === 'PERSON' },
        { label: 'Cargo', value: contact.contactRole, hidden: contact.kind === 'PERSON' },
        {
          label: 'Telefone',
          value:
            phones.length > 0 ? (
              <Lines>
                {phones.map((phone, index) => (
                  <PhoneLine key={index} contact={contact} phone={phone} />
                ))}
              </Lines>
            ) : null,
        },
        {
          label: 'Email',
          value:
            emails.length > 0 ? (
              <Lines>
                {emails.map(({ address, type }, index) => (
                  <View key={index} style={styles.line}>
                    <Copyable value={address} detail={emailType({ address, type })} label="E-mail" />
                    <IconButton
                      icon="envelope"
                      label={`Escrever para ${address} no aplicativo de e-mail`}
                      variant="neutral"
                      size={36}
                      iconSize={18}
                      onPress={() =>
                        visit(`mailto:${address}`, 'Não foi possível abrir o aplicativo de e-mail.')
                      }
                    />
                  </View>
                ))}
              </Lines>
            ) : null,
        },
        {
          label: 'Site',
          value:
            websites.length > 0 ? (
              <Lines>
                {websites.map(({ url }, index) => (
                  <Text
                    key={index}
                    tone="primary"
                    accessibilityRole="link"
                    onPress={() =>
                      visit(
                        /^https?:\/\//i.test(url) ? url : `https://${url}`,
                        'Não foi possível abrir este site.',
                      )
                    }
                  >
                    {url}
                  </Text>
                ))}
              </Lines>
            ) : null,
        },
        {
          label: 'Endereço',
          value:
            addresses.length > 0 ? (
              <Lines>
                {addresses.map((address, index) => {
                  const text = addressLabel(address);
                  return (
                    <View key={index} style={styles.line}>
                      <Copyable value={text} label="Endereço" />
                      <IconButton
                        icon="map-marker-alt"
                        label={`Ver no mapa: ${spoken(text)}`}
                        variant="neutral"
                        size={36}
                        iconSize={18}
                        onPress={() =>
                          // No aplicativo Mapas, e não no navegador de dentro do app.
                          void Linking.openURL(`https://maps.apple.com/?q=${encodeURIComponent(text)}`).catch(
                            () => toast.error('Não foi possível abrir o mapa.'),
                          )
                        }
                      />
                    </View>
                  );
                })}
              </Lines>
            ) : null,
        },
      ]}
    />
  );
}

/** Um telefone com a ligação e o WhatsApp do próprio número. O fax não recebe nenhum dos dois. */
function PhoneLine({ contact, phone }: { contact: ContactListItem; phone: Contact['phones'][number] }) {
  const { call, whatsapp } = useContactActions({ ...contact, phones: [phone] });
  return (
    <View style={styles.line}>
      <Copyable
        value={phone.number}
        detail={[phoneType(phone), phone.operator && `(${phone.operator})`].filter(Boolean).join(' ')}
        separator=" · "
        label="Telefone"
      />
      {call && (
        <IconButton
          icon="phone"
          label={`Ligar para ${phone.number}`}
          variant="neutral"
          size={36}
          iconSize={18}
          onPress={call}
        />
      )}
      {whatsapp && (
        <IconButton
          icon="whatsapp"
          label={`WhatsApp para ${phone.number}`}
          variant="neutral"
          size={36}
          iconSize={18}
          onPress={whatsapp}
        />
      )}
    </View>
  );
}

const Lines = ({ children }: { children: ReactNode }) => <View style={styles.lines}>{children}</View>;

/** Valor que se copia com um toque. `detail` é um complemento em cinza, que não vai na cópia. */
function Copyable({
  value,
  detail,
  separator = ' ',
  label,
}: {
  value: string;
  detail?: string | null;
  separator?: string;
  label: string;
}) {
  const toast = useToast();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[label, spoken(value), detail].filter(Boolean).join(', ')}
      accessibilityHint="Copia o valor"
      hitSlop={space.xs + 2}
      onPress={() => void Clipboard.setStringAsync(value).then(() => toast.success('Copiado.'))}
      style={({ pressed }) => [styles.copyable, pressed && styles.pressed]}
    >
      <Text style={styles.copyableText}>
        {value}
        {!!detail && <Text tone="muted">{`${separator}${detail}`}</Text>}
      </Text>
      <Icon name="copy" size={14} color={colors.subtle} style={styles.copyIcon} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sections: { gap: space.xxl + space.xs },
  lines: { gap: space.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  copyable: { flexGrow: 1, flexShrink: 1, flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  copyableText: { flexShrink: 1 },
  copyIcon: { marginTop: 3 },
  pressed: { opacity: 0.6 },
});
