import { router, type Href } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { formatCpfCnpj } from '@orvya/shared';
import { Badge, type BadgeTone } from '@/components/Badge';
import { Card, Details, type Detail } from '@/components/Card';
import type { IconName } from '@/components/Icon';
import { MenuGroup, MenuRow } from '@/components/Row';
import { Text } from '@/components/Text';
import { percent } from '@/features/honorarios/rules';
import { money, plural } from '@/lib/format';
import { colors, fonts, space } from '@/theme';
import { eventText, eventTime } from './rules';
import type { Charge, ChargeItem, HistoryEntry, Payer } from './types';

/** Valor em destaque, situação, de quem é e quando vence. */
export function Hero({
  value,
  status,
  name,
  lines,
}: {
  value: string;
  status: { label: string; tone: BadgeTone };
  name: string;
  lines: (string | null | undefined | false)[];
}) {
  return (
    <View style={styles.hero}>
      <View style={styles.amount}>
        <Text variant="title" style={styles.value}>
          {money(value)}
        </Text>
        <Badge tone={status.tone}>{status.label}</Badge>
      </View>
      <Text variant="input">{name}</Text>
      {lines.filter(Boolean).map((line) => (
        <Text key={String(line)} tone="muted">
          {line}
        </Text>
      ))}
    </View>
  );
}

export interface ChargeAction {
  icon: IconName;
  label: string;
  onPress: () => void;
  hidden?: boolean;
  loading?: boolean;
  danger?: boolean;
}

/** Ações em linhas. As que não cabem na situação da cobrança não aparecem; sem nenhuma, o grupo some. */
export function ActionGroup({
  title,
  actions,
  busy,
}: {
  title: string;
  actions: ChargeAction[];
  busy?: boolean;
}) {
  const visible = actions.filter((action) => !action.hidden);
  if (!visible.length) return null;
  return (
    <MenuGroup title={title}>
      {visible.map(({ icon, label, onPress, loading, danger }, index) => (
        <MenuRow
          key={label}
          icon={icon}
          label={label}
          danger={danger}
          hideArrow
          disabled={busy || loading}
          badge={loading ? <ActivityIndicator size="small" color={colors.muted} /> : undefined}
          last={index === visible.length - 1}
          onPress={onPress}
        />
      ))}
    </MenuGroup>
  );
}

const amountOf = ({ type, value }: { type: string; value: number }) =>
  type === 'FIXED' ? money(value) : `${percent(value)}%`;

/** Juros, multa e desconto combinados na emissão. O que é zero não aparece. */
export function adjustmentDetails({ interestPct, fine, discount }: Charge): Detail[] {
  const days = discount?.dueDateLimitDays ?? 0;
  const until = days ? `até ${plural(days, 'dia', 'dias')} antes do vencimento` : 'até o vencimento';
  return [
    { label: 'Juros ao mês', value: `${percent(interestPct ?? 0)}%`, hidden: !interestPct },
    { label: 'Multa por atraso', value: fine && amountOf(fine), hidden: !fine?.value },
    { label: 'Desconto', value: discount && `${amountOf(discount)} ${until}`, hidden: !discount?.value },
  ];
}

/** Dados do pagador. O nome abre o contato, quando há um ligado à cobrança. */
export function PayerCard({ payer, contactId }: { payer: Payer; contactId: string | null }) {
  return (
    <>
      <Card title="Dados do cliente" compact>
        <Details
          items={[
            { label: 'Nome', value: payer.name },
            {
              label: payer.document?.length === 14 ? 'CNPJ' : 'CPF',
              value: payer.document && formatCpfCnpj(payer.document),
              hidden: !payer.document,
            },
            { label: 'Telefone', value: payer.phone, hidden: !payer.phone },
            { label: 'E-mail', value: payer.email, hidden: !payer.email },
            { label: 'Endereço', value: payer.address, hidden: !payer.address },
          ]}
        />
      </Card>
      {!!contactId && (
        <MenuGroup>
          <MenuRow
            icon="user"
            label="Abrir o contato"
            last
            onPress={() => router.push(`/contatos/${contactId}` as Href)}
          />
        </MenuGroup>
      )}
    </>
  );
}

/** Do que a cobrança é feita. Com um item só, ele repete o valor e a descrição, e o cartão não aparece. */
export function ItemsCard({ items }: { items: ChargeItem[] | null }) {
  if (!items || (items.length < 2 && (items[0]?.amount ?? 1) === 1)) return null;
  return (
    <Card title="Itens de cobrança" compact>
      <Details
        inline
        items={items.map((item, index) => ({
          label:
            item.amount > 1
              ? `${item.name} (${item.amount} × ${money(item.value)})`
              : item.name || `Item ${index + 1}`,
          value: money(item.value * item.amount),
        }))}
      />
    </Card>
  );
}

export function HistoryCard({ history }: { history: HistoryEntry[] | null }) {
  const events = (history ?? []).flatMap(({ at, message }) => {
    const text = eventText(message);
    return text ? [{ when: eventTime(at), text }] : [];
  });
  if (!events.length) return null;
  return (
    <Card title="Histórico" compact>
      <View style={styles.events}>
        {events.map(({ when, text }, index) => (
          <View key={index} accessible style={styles.event}>
            <Text>{text}</Text>
            {!!when && (
              <Text variant="small" tone="muted">
                {when}
              </Text>
            )}
          </View>
        ))}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  hero: { gap: space.xs },
  amount: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.md },
  value: { fontFamily: fonts.semibold },
  events: { gap: space.md },
  event: { gap: 2 },
});
