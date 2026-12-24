import { router, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import type { MenuAction, MenuIcon } from '@/components/Menu';
import { Row, RowText, RowTitle } from '@/components/Row';
import { TagChips } from '@/features/etiquetas/Tags';
import { SwipeRow, type SwipeAction } from '@/components/SwipeRow';
import { ask } from '@/lib/dialogs';
import { colors, space } from '@/theme';
import { KindIcon } from './KindIcon';
import { documentLabel, joined, KIND_LABEL, spoken } from './labels';
import type { ContactListItem } from './types';
import { useContactActions } from './useContactActions';

/** Espaço que não quebra a linha: no menu, estreito, um número de telefone fica inteiro. */
const HARD_SPACE = '\u00a0';

/** Itens do menu da linha: com mais de um número ou endereço, cada um é um item, com o nome dele. */
const itemsOf = (label: string, icon: MenuIcon, options: MenuAction[]): MenuAction[] =>
  options.length > 1
    ? options.map((option) => ({
        ...option,
        icon,
        label: `${label} para ${option.label.replaceAll(' ', HARD_SPACE)}`,
      }))
    : options.map(({ onPress }) => ({ label, icon, onPress }));

/** No gesto não há botão de onde a lista saia: com mais de um número, a escolha é uma pergunta. */
async function callOne(options: MenuAction[]) {
  if (options.length < 2) return options[0]?.onPress();
  const number = await ask({
    title: 'Ligar',
    answers: options.map(({ label, description }) => ({ value: label, label: joined(label, description) })),
  });
  options.find(({ label }) => label === number)?.onPress();
}

/** Contato na lista: abre ao tocar; ao arrastar ou segurar, as ações que dá para fazer com ele. */
export function ContactRow({ contact }: { contact: ContactListItem }) {
  const { call, whatsapp, email, edit, remove } = useContactActions(contact);
  const manage: (SwipeAction & MenuAction & { icon: MenuIcon })[] = [];
  if (edit)
    manage.push({ label: 'Editar', icon: 'edit', color: colors.primary, divided: true, onPress: edit });
  if (remove)
    manage.push({
      label: 'Excluir',
      icon: 'trash-alt',
      color: colors.danger,
      destructive: true,
      onPress: () => void remove(),
    });
  const menu = {
    actions: [
      ...itemsOf('Ligar', 'phone', call),
      ...itemsOf('WhatsApp', 'message-dots', whatsapp),
      ...itemsOf('Enviar e-mail', 'envelope', email),
      ...manage,
    ],
  };
  const { name, kind, isClient, nickname, phones, emails, documents, tags } = contact;
  const details = joined(nickname, phones[0]?.number, emails[0]?.address) || documentLabel(documents) || '—';
  return (
    <SwipeRow
      leading={
        call.length > 0
          ? [{ label: 'Ligar', icon: 'phone', color: colors.success, onPress: () => void callOne(call) }]
          : []
      }
      trailing={manage}
    >
      <Row
        onPress={() => router.push(`/contatos/${contact.id}` as Href)}
        menu={menu}
        accessibilityLabel={[
          name,
          KIND_LABEL[kind],
          isClient ? 'Cliente' : 'Contato',
          details !== '—' && spoken(details),
          tags.length > 0 && `Etiquetas: ${tags.map((tag) => tag.name).join(', ')}`,
        ]
          .filter(Boolean)
          .join(', ')}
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
