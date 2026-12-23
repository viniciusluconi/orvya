import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, ButtonRow } from '@/components/Button';
import { Card } from '@/components/Card';
import { AssistantSymbol } from '@/components/Logo';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { colors, space } from '@/theme';
import { cleanAssistantText } from './cleanText';
import { assistantError } from './errors';
import { openAssistant, type Subject } from './open';
import { Pulse } from './Pulse';
import { useAssistant, type AssistantFeature } from './status';

/**
 * Moldura dos cartões do Assistente: o símbolo e o nome, o conteúdo, as ações e, quando há um texto gerado, o aviso de
 * que ele precisa ser conferido.
 */
export function AssistantCard({
  children,
  actions,
  notes = [],
  generated,
}: {
  children?: ReactNode;
  /** Botões embaixo do conteúdo. */
  actions?: ReactNode;
  /** Observações do servidor sobre a resposta, em letras pequenas. */
  notes?: string[];
  /** Há um texto do Assistente: mostra "Gerado pelo Assistente. Confira antes de usar.", ou o aviso informado. */
  generated?: boolean | string;
}) {
  return (
    <Card compact style={styles.card}>
      <View style={styles.body}>
        <View style={styles.title}>
          <AssistantSymbol size={20} color={colors.primary} />
          <Text variant="heading" accessibilityRole="header">
            Assistente
          </Text>
        </View>
        {children}
        {actions && <ButtonRow>{actions}</ButtonRow>}
        {(notes.length > 0 || !!generated) && (
          <View style={styles.footer}>
            {notes.map((note, index) => (
              <Text key={index} variant="small" tone="muted">
                {cleanAssistantText(note)}
              </Text>
            ))}
            {!!generated && (
              <Text variant="small" tone="muted">
                {generated === true ? 'Gerado pelo Assistente. Confira antes de usar.' : generated}
              </Text>
            )}
          </View>
        )}
      </View>
    </Card>
  );
}

/**
 * Pedido ao Assistente antes de haver um resultado: o botão e, embaixo, o que ele faz, o andamento, o erro ou o motivo de
 * não dar para usar agora.
 */
export function AssistantRequest({
  feature,
  label,
  hint,
  working,
  running,
  error,
  onPress,
}: {
  feature: AssistantFeature;
  label: string;
  hint: string;
  /** O que ele está fazendo, enquanto a resposta não chega. */
  working: string;
  running: boolean;
  error?: unknown;
  onPress: () => void;
}) {
  const { usable, reason } = useAssistant();
  const ready = usable(feature);
  return (
    <>
      {!!error && !running && <Banner tone="danger">{assistantError(error)}</Banner>}
      <Button
        title={label}
        size="sm"
        loading={running}
        disabled={!ready}
        accessibilityHint={ready ? undefined : (reason ?? undefined)}
        onPress={onPress}
        style={styles.request}
      />
      {running ? <Pulse>{working}</Pulse> : <Text tone="muted">{ready ? hint : (reason ?? hint)}</Text>}
    </>
  );
}

/** Título em destaque e os itens embaixo, com marcador. Sem itens, não ocupa espaço. */
export function AssistantList({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <View style={styles.list}>
      <Text variant="strong">{title}</Text>
      {items.map((item, index) => (
        <View key={index} style={styles.item}>
          <Text accessible={false}>•</Text>
          <Text style={styles.itemText}>{cleanAssistantText(item)}</Text>
        </View>
      ))}
    </View>
  );
}

/** "Conversar sobre este processo": conversa nova com o registro citado. Some quando o chat está desligado. */
export function AssistantChatLink({ children, about }: { children: string; about: Subject }) {
  if (!useAssistant().visible('copilot')) return null;
  return (
    <Button
      title={children}
      variant="link"
      size="sm"
      icon="comment-dot"
      onPress={() => openAssistant(about)}
      style={styles.link}
    />
  );
}

const styles = StyleSheet.create({
  card: { borderColor: colors.primary200 },
  body: { gap: space.sm + 2 },
  title: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  footer: { gap: 2 },
  request: { alignSelf: 'flex-start' },
  list: { gap: space.xs },
  item: { flexDirection: 'row', gap: space.sm, paddingLeft: space.xs },
  itemText: { flex: 1 },
  link: { alignSelf: 'flex-start', marginLeft: -space.sm },
});
