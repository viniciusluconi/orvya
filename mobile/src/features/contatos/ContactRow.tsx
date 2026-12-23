import { router, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import type { IconName } from '@/components/Icon';
import { Row, RowText, RowTitle } from '@/components/Row';
import { TagChips } from '@/features/etiquetas/Tags';
import { SwipeRow } from '@/features/processos/SwipeRow';
import { showMenu } from '@/lib/dialogs';
import { colors, space } from '@/theme';
import { KindIcon } from './KindIcon';
import { documentLabel, joined, KIND_LABEL, spoken } from './labels';
import type { ContactListItem } from './types';
import { useContactActions } from './useContactActions';

interface RowAction {
  label: string;
  icon: IconName;
  color: string;
  destructive?: boolean;
  /** Vazio quando não dá para fazer. */
  run?: () => unknown;
}

const available = (actions: RowAction[]) =>
  actions.flatMap(({ run, ...action }) => (run ? [{ ...action, onPress: () => void run() }] : []));

/** Contato na lista: abre ao tocar; ao arrastar ou segurar, as ações que dá para fazer com ele. */
export function ContactRow({ contact }: { contact: ContactListItem }) {
  const actions = useContactActions(contact);
  const call = available([{ label: 'Ligar', icon: 'phone', color: colors.success, run: actions.call }]);
  const write = available([
    { label: 'WhatsApp', icon: 'whatsapp', color: colors.success, run: actions.whatsapp },
    { label: 'Enviar e-mail', icon: 'envelope', color: colors.primary, run: actions.email },
  ]);
  const manage = available([
    { label: 'Editar', icon: 'edit', color: colors.primary, run: actions.edit },
    { label: 'Excluir', icon: 'trash-alt', color: colors.danger, destructive: true, run: actions.remove },
  ]);
  const menu = [...call, ...write, ...manage];
  const { name, kind, isClient, nickname, phones, emails, documents, tags } = contact;
  const details = joined(nickname, phones[0]?.number, emails[0]?.address) || documentLabel(documents) || '—';
  return (
    <SwipeRow leading={call} trailing={manage}>
      <Row
        onPress={() => router.push(`/contatos/${contact.id}` as Href)}
        onLongPress={menu.length ? () => showMenu(menu, { title: name }) : undefined}
        accessibilityLabel={[
          name,
          KIND_LABEL[kind],
          isClient ? 'Cliente' : 'Contato',
          details !== '—' && spoken(details),
          tags.length > 0 && `Etiquetas: ${tags.map((tag) => tag.name).join(', ')}`,
        ]
          .filter(Boolean)
          .join(', ')}
        accessibilityActions={menu.map(({ label }) => ({ name: label, label }))}
        onAccessibilityAction={(action) => menu.find(({ label }) => label === action)?.onPress()}
        leading={<KindIcon kind={kind} />}
      >
        <View style={styles.top}>
          <View style={styles.name}>
            <RowTitle lines={2}>{name}</RowTitle>
          </View>
          {isClient && <Badge tone="info">Cliente</Badge>}
        </View>
        <RowText muted>{details}</RowText>
        <TagChips tags={tags} max={2} />
      </Row>
    </SwipeRow>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  name: { flex: 1 },
});
