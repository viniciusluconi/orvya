import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { Badge } from '@/components/Badge';
import { Card } from '@/components/Card';
import { Icon, type IconName } from '@/components/Icon';
import { Block, RowLine } from '@/components/Surface';
import { Text } from '@/components/Text';
import { colors, radius, space } from '@/theme';
import { AUTH, CHANNEL, formatPhone, recipientStatus } from './labels';
import { withoutProvider } from './service';
import type { EnvelopeDetail, EnvelopeRecipient } from './types';

/** Destinatários na ordem do envelope: situação, por onde recebem e como se identificam. */
export function Recipients({ envelope }: { envelope: EnvelopeDetail }) {
  const { recipients, signingOrder } = envelope;
  return (
    <Card title={`Destinatários (${recipients.length})`} icon="users" flush>
      {recipients.length ? (
        recipients.map((recipient, index) => (
          <Recipient
            key={recipient.id ?? `${index} ${recipient.name}`}
            recipient={recipient}
            order={signingOrder ? recipient.routingOrder : undefined}
            last={index === recipients.length - 1}
          />
        ))
      ) : (
        <Text tone="muted" style={styles.empty}>
          Nenhum destinatário
        </Text>
      )}
    </Card>
  );
}

/** Por onde o convite chega: o celular do WhatsApp ou do SMS, ou o e-mail. */
function deliveryOf({ channel, phone, email }: EnvelopeRecipient): { icon: IconName; text: string } | null {
  if (phone && channel !== 'email') {
    const via = channel ? CHANNEL[channel] : null;
    return {
      icon: via?.icon ?? 'phone',
      text: [formatPhone(phone), via?.label].filter(Boolean).join(' · '),
    };
  }
  return email ? { icon: 'envelope', text: email } : null;
}

/** Como a pessoa se identifica, com os códigos para abrir e o CPF ou CNPJ. */
function identityOf(recipient: EnvelopeRecipient) {
  const { authMethod, phone, channel, taxId } = recipient;
  const label = authMethod
    ? (withoutProvider(recipient.authLabel) ?? AUTH[authMethod]?.label ?? 'Autenticação')
    : null;
  const codeByPhone = phone && channel === 'email' && (authMethod === 'sms' || authMethod === 'whatsapp');
  return {
    icon: (authMethod && AUTH[authMethod]?.icon) || ('shield-check' as const),
    text: label && (codeByPhone ? `${label} · ${formatPhone(phone)}` : label),
    extras: [
      recipient.hasAccessCode && 'Código de acesso para abrir',
      recipient.smsAuth && 'Código por SMS para abrir',
      recipient.whatsappAuth && 'Código pelo WhatsApp para abrir',
      taxId && `CPF/CNPJ informado: ${taxId}`,
      recipient.requireTaxId &&
        !taxId &&
        recipient.status !== 'signed' &&
        'Informa o CPF ou o CNPJ ao assinar',
    ].filter((text): text is string => !!text),
  };
}

function Recipient({
  recipient,
  order,
  last,
}: {
  recipient: EnvelopeRecipient;
  order?: number;
  last: boolean;
}) {
  const { contact } = recipient;
  const status = recipientStatus(recipient);
  const role = [withoutProvider(recipient.typeLabel), recipient.roleName].filter(Boolean).join(' · ');
  const delivery = deliveryOf(recipient);
  const identity = identityOf(recipient);
  return (
    <Pressable
      accessible
      accessibilityRole={contact ? 'button' : undefined}
      accessibilityLabel={[
        order !== undefined && `Ordem ${order}`,
        recipient.name,
        recipient.current && 'na vez',
        role,
        status.text.replace(' | ', ', '),
        recipient.declineReason && `motivo: ${recipient.declineReason}`,
        delivery?.text,
        identity.text,
        ...identity.extras,
      ]
        .filter(Boolean)
        .join(', ')}
      accessibilityHint={contact ? 'Abre o contato' : undefined}
      disabled={!contact}
      onPress={() => contact && router.push(`/contatos/${contact.id}` as Href)}
      style={({ pressed }) => [styles.recipient, pressed && { backgroundColor: colors.pressed }]}
    >
      <Avatar name={recipient.name} size={AVATAR} tone={recipient.current ? 'soft' : 'gray'} />
      <View style={styles.text}>
        <View style={styles.name}>
          <Text variant="medium" tone={contact ? 'primary' : 'default'} style={styles.shrink}>
            {order === undefined ? recipient.name : `${order}. ${recipient.name}`}
          </Text>
          {recipient.current && <Badge tone="primary">Na vez</Badge>}
        </View>
        {!!role && (
          <Text variant="small" tone="muted">
            {role}
          </Text>
        )}
        <Badge tone={status.tone} style={styles.status}>
          {status.text}
        </Badge>
        {!!recipient.declineReason && (
          <Text variant="small" tone="danger">{`Motivo: ${recipient.declineReason}`}</Text>
        )}
        {delivery && <Fact icon={delivery.icon}>{delivery.text}</Fact>}
        {!!identity.text && <Fact icon={identity.icon}>{identity.text}</Fact>}
        {identity.extras.map((text) => (
          <Text key={text} variant="small" tone="muted">
            {text}
          </Text>
        ))}
        {!!recipient.privateMessage && (
          <Block style={styles.message}>
            <Text variant="smallStrong">{`Mensagem privada para ${recipient.name}`}</Text>
            <Text variant="small">{recipient.privateMessage}</Text>
          </Block>
        )}
      </View>
      {!last && <RowLine inset={space.lg + AVATAR + space.md} end={space.lg} />}
    </Pressable>
  );
}

function Fact({ icon, children }: { icon: IconName; children: string }) {
  return (
    <View style={styles.fact}>
      <Icon name={icon} size="small" color={colors.muted} style={styles.factIcon} />
      <Text variant="small" style={styles.shrink}>
        {children}
      </Text>
    </View>
  );
}

/** A linha entre duas pessoas começa depois da foto, no texto. */
const AVATAR = 36;

const styles = StyleSheet.create({
  shrink: { flexShrink: 1 },
  empty: { paddingHorizontal: space.lg },
  recipient: {
    flexDirection: 'row',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  text: { flex: 1, gap: space.xs },
  name: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm },
  status: { marginVertical: 2 },
  fact: { flexDirection: 'row', gap: space.sm - 2 },
  factIcon: { marginTop: 1 },
  message: { gap: 2, marginTop: space.xs, padding: space.md, borderRadius: radius.control },
});
