import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Icon, type IconName } from '@/components/Icon';
import { Text } from '@/components/Text';
import { openActivityForm } from '@/features/atividades/openActivityForm';
import { usePerms } from '@/lib/auth';
import { date } from '@/lib/format';
import { storage } from '@/lib/storage';
import { colors, radius, space } from '@/theme';
import type { ActivityKind, ActivityProposal } from './types';

const KINDS: Record<ActivityKind, { proposed: string; plural: string; icon: IconName }> = {
  DEADLINE: { proposed: 'Prazo proposto pelo Assistente', plural: 'prazos', icon: 'calendar-check' },
  TASK: { proposed: 'Tarefa proposta pelo Assistente', plural: 'tarefas', icon: 'check-square' },
  HEARING: { proposed: 'Audiência proposta pelo Assistente', plural: 'audiências', icon: 'gavel' },
  EVENT: { proposed: 'Evento proposto pelo Assistente', plural: 'eventos', icon: 'calendar-alt' },
};

/**
 * O servidor não sabe quais propostas já viraram atividade. O aparelho guarda, para o botão não voltar depois de reabrir a
 * conversa e a pessoa não criar a mesma atividade duas vezes. Só identificadores, das propostas mais recentes.
 */
const STORAGE_KEY = 'assistente:propostas-criadas';
const REMEMBERED = 200;
type Created = Record<string, string>;

const createdFrom = (key: string) => storage.get<Created>(STORAGE_KEY)?.[key] ?? null;
function rememberCreated(key: string, activityId: string) {
  const entries = Object.entries(storage.get<Created>(STORAGE_KEY) ?? {}).slice(1 - REMEMBERED);
  storage.set(STORAGE_KEY, Object.fromEntries([...entries, [key, activityId]]));
}

/** Prazo, tarefa, audiência ou evento proposto: abre o formulário de sempre, preenchido, para conferir e salvar. */
export function ActivityCard({
  proposal,
  messageId,
  position,
  live,
}: {
  proposal: ActivityProposal;
  messageId: string;
  /** Lugar da proposta na mensagem, que não muda depois de a resposta terminar. */
  position: number;
  /** A resposta ainda chega, e a mensagem não tem o endereço definitivo. */
  live: boolean;
}) {
  const perms = usePerms();
  const { type, title, titleItemId, matterId, matterTitle, responsible } = proposal;
  const kind = KINDS[type];
  const key = `${messageId}:${position}`;
  const [justCreated, setJustCreated] = useState<string | null>(null);
  const created = justCreated ?? createdFrom(key);
  const allowed = !perms.readOnly && perms.canCreateActivity(type);
  const details = [
    `${date(proposal.date)}${proposal.time ? ` às ${proposal.time}` : ''}`,
    matterTitle,
    responsible?.label,
  ]
    .filter(Boolean)
    .join(' · ');

  const review = () =>
    openActivityForm(
      {
        type,
        title,
        titleItemId,
        date: proposal.date,
        time: proposal.time,
        description: proposal.description,
        responsible: responsible && {
          id: responsible.id,
          name: responsible.name ?? responsible.label,
          kind: responsible.kind,
        },
        onSaved: (activity) => {
          rememberCreated(key, activity.id);
          setJustCreated(activity.id);
        },
      },
      { matter: matterId ? { id: matterId, label: matterTitle ?? 'Processo' } : null },
    );

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <View style={styles.icon}>
          <Icon name={kind.icon} size={20} />
        </View>
        <View style={styles.texts}>
          <Text variant="small" tone="muted">
            {kind.proposed}
          </Text>
          <Text variant="medium">{title}</Text>
          <Text variant="small" tone="muted">
            {details}
          </Text>
        </View>
      </View>
      {created ? (
        <View style={styles.created}>
          <Icon name="check-circle" size={16} color={colors.success} />
          <Text variant="medium" tone="success">
            Criado
          </Text>
          <Button
            title="Abrir"
            variant="link"
            size="sm"
            accessibilityLabel={`Abrir ${title}`}
            onPress={() => router.push(`/atividades/${created}` as Href)}
          />
        </View>
      ) : allowed ? (
        <Button
          title="Revisar e criar"
          size="sm"
          disabled={live}
          accessibilityLabel={`Revisar e criar: ${title}`}
          onPress={review}
          style={styles.button}
        />
      ) : (
        <Text variant="small" tone="muted">
          {perms.readOnly
            ? 'Escritório em modo somente leitura'
            : `Seu perfil não permite criar ${kind.plural}`}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: space.md,
    padding: space.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sheet,
    borderCurve: 'continuous',
  },
  head: { flexDirection: 'row', gap: space.md },
  icon: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.control,
    backgroundColor: colors.neutral,
  },
  texts: { flex: 1, gap: 2 },
  button: { alignSelf: 'flex-start' },
  created: { flexDirection: 'row', alignItems: 'center', gap: space.sm - 2 },
});
