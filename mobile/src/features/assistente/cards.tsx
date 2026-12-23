import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import type { IconName } from '@/components/Icon';
import { Skeleton } from '@/components/Loading';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { date, dateTime, money } from '@/lib/format';
import { hrefFor, openAppLink } from '@/lib/links';
import { colors, space } from '@/theme';
import { AssistantCard, AssistantChatLink, AssistantList, AssistantRequest } from './AssistantCard';
import { cleanAssistantText } from './cleanText';
import { assistantError } from './errors';
import { RecordChip } from './RecordChip';
import { useAssistant } from './status';
import { useAssistantTask, useTaskResult, type TaskResponse } from './tasks';

export { AssistantCard, AssistantChatLink, AssistantList, AssistantRequest } from './AssistantCard';

interface MatterSummary {
  summary: string;
  current: string;
  /** Do mais antigo ao mais novo; a data é pura ('AAAA-MM-DD'). */
  timeline: { date: string | null; event: string }[];
  nextSteps: string[];
  attention: string[];
}

/** Resumo do processo pelo Assistente. Some quando o Assistente não atende processos deste escritório. */
export function MatterAssistantCard({
  matterId,
  secrecy,
  title,
}: {
  matterId: string;
  /** Segredo de justiça: o cartão explica que o Assistente fica desligado. */
  secrecy?: boolean;
  /** Nome do processo, para a conversa aberta daqui. */
  title?: string;
}) {
  const { visible } = useAssistant();
  const { readOnly } = usePerms();
  const key = ['captain', 'matter', matterId];
  const task = useAssistantTask<TaskResponse<MatterSummary>>(key, `/captain/tasks/matters/${matterId}`);
  const data = useTaskResult<TaskResponse<MatterSummary>>(key);
  if (!visible('matters')) return null;
  if (secrecy)
    return (
      <AssistantCard>
        <Text tone="muted">Processo em segredo de justiça: o Assistente fica desligado para ele.</Text>
      </AssistantCard>
    );
  if (!data) {
    if (readOnly) return null;
    return (
      <AssistantCard>
        <AssistantRequest
          feature="matters"
          label="Resumir processo"
          hint="Situação, linha do tempo e próximos passos, a partir dos andamentos e publicações."
          working="Lendo os andamentos e as publicações…"
          running={task.running}
          error={task.error}
          onPress={task.run}
        />
      </AssistantCard>
    );
  }
  const { summary, current, timeline, nextSteps, attention } = data.result;
  return (
    <AssistantCard
      generated
      notes={data.notes}
      actions={
        <AssistantChatLink about={{ type: 'matter', id: matterId, label: title || 'Processo' }}>
          Conversar sobre este processo
        </AssistantChatLink>
      }
    >
      {!!summary && <Text selectable>{cleanAssistantText(summary)}</Text>}
      <Labeled label="Situação atual">{current}</Labeled>
      {timeline.length > 0 && (
        <View style={styles.block}>
          <Text variant="strong">Linha do tempo</Text>
          <View style={styles.timeline}>
            {timeline.map((entry, index) => (
              <Text key={index}>
                <Text tone="muted">{entry.date ? date(entry.date) : 'Sem data'}</Text>
                {` · ${cleanAssistantText(entry.event)}`}
              </Text>
            ))}
          </View>
        </View>
      )}
      <AssistantList title="Próximos passos" items={nextSteps} />
      <AssistantList title="Pontos de atenção" items={attention} />
    </AssistantCard>
  );
}

interface ContactInsights {
  insight: {
    topics: {
      title: string;
      detail: string;
      action: string;
      sources: { type: string; id: string; label: string; link: string }[];
    }[];
    notes: string[];
    at: string | null;
  } | null;
  /** O texto guardado usou um registro que a pessoa não vê mais. */
  stale?: boolean;
  pending: { id: string; title: string; date: string | null; overdue: boolean; link: string }[];
  /** Vazio para quem não acessa o financeiro. */
  overdueCharges:
    { id: string; number: number; dueDate: string | null; value: string; link: string }[] | null;
}

const SOURCE_ICONS: Record<string, IconName> = {
  MATTER: 'folder',
  CONSULTATION: 'user-sound',
  ACTIVITY: 'calendar-alt',
};

/** Tópicos à vista antes de "Ver todos": o cartão fica no alto do cadastro. */
const TOPICS_SHOWN = 3;
const PENDING_SHOWN = 8;

/** Tópicos, pendências e cobranças vencidas de um cliente, pelo Assistente. */
export function ContactAssistantCard({ contactId }: { contactId: string }) {
  const assistant = useAssistant();
  const { readOnly } = usePerms();
  const [all, setAll] = useState(false);
  const visible = assistant.visible('matters');
  const key = ['captain', 'contact-insights', contactId];
  const stored = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      api.get<ContactInsights>(`/captain/contacts/${contactId}/insights`, undefined, { signal }),
    enabled: visible,
    retry: false,
  });
  const task = useAssistantTask<ContactInsights>(key, `/captain/tasks/contacts/${contactId}`);
  if (!visible) return null;
  if (stored.isPending)
    return (
      <AssistantCard>
        <Skeleton width="86%" height={14} />
        <Skeleton width="62%" height={14} />
      </AssistantCard>
    );
  const insight = stored.data?.insight ?? null;
  const pending = stored.data?.pending ?? [];
  const charges = stored.data?.overdueCharges ?? [];
  // Só para consulta e sem nada guardado: não há o que mostrar nem o que pedir.
  if (readOnly && !insight && !pending.length && !charges.length) return null;
  const topics = all ? (insight?.topics ?? []) : (insight?.topics.slice(0, TOPICS_SHOWN) ?? []);
  const hidden = (insight?.topics.length ?? 0) - topics.length;
  return (
    <AssistantCard>
      {stored.error && (
        <Banner tone="danger" action={{ label: 'Tentar novamente', onPress: () => void stored.refetch() }}>
          {assistantError(stored.error)}
        </Banner>
      )}
      {!insight && !readOnly && (
        <AssistantRequest
          feature="matters"
          label="Gerar insights do cliente"
          hint={
            stored.data?.stale
              ? 'Os processos ou atendimentos deste cliente mudaram desde a última vez. Gere de novo.'
              : 'Tópicos para falar com o cliente, com a ação sugerida e a fonte.'
          }
          working="Lendo os processos, atendimentos e atividades…"
          running={task.running}
          error={task.error}
          onPress={task.run}
        />
      )}
      {insight && (
        <>
          {!!task.error && !task.running && <Banner tone="danger">{assistantError(task.error)}</Banner>}
          {topics.map((topic, index) => (
            <View key={index} style={styles.block}>
              <Text variant="strong">{cleanAssistantText(topic.title)}</Text>
              {!!topic.detail && <Text>{cleanAssistantText(topic.detail)}</Text>}
              <Labeled label="Ação sugerida">{topic.action}</Labeled>
              {topic.sources.length > 0 && (
                <View style={styles.sources}>
                  {topic.sources.map((source) => (
                    <RecordChip
                      key={`${source.type}:${source.id}`}
                      icon={SOURCE_ICONS[source.type] ?? 'file-alt'}
                      label={source.label}
                      onPress={hrefFor(source.link) ? () => void openAppLink(source.link) : undefined}
                    />
                  ))}
                </View>
              )}
            </View>
          ))}
          {(hidden > 0 || all) && insight.topics.length > TOPICS_SHOWN && (
            <Button
              title={all ? 'Ver menos' : 'Ver todos'}
              variant="link"
              size="sm"
              onPress={() => setAll(!all)}
              style={styles.link}
            />
          )}
          {insight.notes.map((note, index) => (
            <Text key={index} variant="small" tone="muted">
              {cleanAssistantText(note)}
            </Text>
          ))}
          <Text variant="small" tone="muted">
            {`Gerado pelo Assistente${insight.at ? ` em ${dateTime(insight.at)}` : ''}. Confira antes de usar.`}
          </Text>
          {!readOnly && (
            <Button
              title="Refazer"
              variant="link"
              size="sm"
              loading={task.running}
              disabled={!assistant.usable('matters')}
              accessibilityHint={assistant.usable('matters') ? undefined : (assistant.reason ?? undefined)}
              onPress={task.run}
              style={styles.link}
            />
          )}
        </>
      )}
      {pending.length > 0 && (
        <View style={styles.block}>
          <Text variant="strong">Pendências</Text>
          {pending.slice(0, PENDING_SHOWN).map((item) => (
            <RecordLine
              key={item.id}
              link={item.link}
              title={item.title}
              detail={item.date && date(item.date)}
              overdue={item.overdue}
            />
          ))}
        </View>
      )}
      {charges.length > 0 && (
        <View style={styles.block}>
          <Text variant="strong">Cobranças vencidas</Text>
          {charges.map((charge) => (
            <RecordLine
              key={charge.id}
              link={charge.link}
              title={`Fatura ${charge.number}`}
              detail={[money(charge.value), charge.dueDate && `venceu em ${date(charge.dueDate)}`]
                .filter(Boolean)
                .join(' · ')}
            />
          ))}
        </View>
      )}
    </AssistantCard>
  );
}

function Labeled({ label, children }: { label: string; children: string }) {
  if (!children) return null;
  return (
    <Text>
      <Text variant="strong">{`${label}: `}</Text>
      {cleanAssistantText(children)}
    </Text>
  );
}

/** Pendência ou cobrança do cliente: a linha toda abre o registro. Sem tela no app para o endereço, fica só o texto. */
function RecordLine({
  link,
  title,
  detail,
  overdue,
}: {
  link: string;
  title: string;
  detail: string | null;
  overdue?: boolean;
}) {
  const opens = !!hrefFor(link);
  return (
    <Pressable
      accessible
      accessibilityRole={opens ? 'link' : undefined}
      disabled={!opens}
      onPress={() => openAppLink(link)}
      style={({ pressed }) => [styles.line, pressed && styles.pressed]}
    >
      <Text style={styles.lineText}>
        <Text style={opens && styles.underlined}>{title}</Text>
        {!!detail && <Text tone="muted">{`  ${detail}`}</Text>}
      </Text>
      {overdue && <Badge tone="danger">Vencida</Badge>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  block: { gap: space.xs },
  timeline: { gap: space.xs, paddingLeft: space.md, borderLeftWidth: 1, borderLeftColor: colors.border },
  link: { alignSelf: 'flex-start', marginLeft: -space.sm },
  sources: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm - 2, paddingTop: 2 },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 36 },
  lineText: { flexShrink: 1 },
  pressed: { opacity: 0.6 },
  underlined: { textDecorationLine: 'underline', textDecorationColor: colors.border },
});
