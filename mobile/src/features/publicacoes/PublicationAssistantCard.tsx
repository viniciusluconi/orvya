import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Text } from '@/components/Text';
import {
  AssistantCard,
  AssistantChatLink,
  AssistantList,
  AssistantRequest,
} from '@/features/assistente/AssistantCard';
import { cleanAssistantText } from '@/features/assistente/cleanText';
import { assistantError } from '@/features/assistente/errors';
import { Pulse } from '@/features/assistente/Pulse';
import { useAssistant } from '@/features/assistente/status';
import { useAssistantTask } from '@/features/assistente/tasks';
import { ApiError } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { date, dateTime } from '@/lib/format';
import { space } from '@/theme';
import { analysisKey, useAnalysis } from './queries';
import { assignHref, publicationName } from './rules';
import type { PublicationAnalysis, PublicationDetail, PublicationSuggestion } from './types';

/**
 * Leitura do Assistente: o ato, o resumo, a providência, os prazos sugeridos e os pontos de atenção. Muitas chegam prontas,
 * feitas quando a publicação entrou; as outras são pedidas aqui. Some quando o escritório não tem o Assistente.
 */
export function PublicationAssistantCard({ publication: p }: { publication: PublicationDetail }) {
  const perms = usePerms();
  const visible = useAssistant().visible('publications');
  const stored = useAnalysis(p.id, visible);
  const task = useAssistantTask<PublicationAnalysis>(
    analysisKey(p.id),
    `/captain/tasks/publications/${p.id}`,
  );
  if (!visible) return null;
  if (stored.data) return <Analysis publication={p} analysis={stored.data} />;
  if (stored.isPending)
    return (
      <AssistantCard>
        <Pulse>Procurando a análise desta publicação…</Pulse>
      </AssistantCard>
    );
  if (stored.error instanceof ApiError && stored.error.code === 'CAPTAIN_SECRECY')
    return (
      <AssistantCard>
        <Text tone="muted">{assistantError(stored.error)}</Text>
      </AssistantCard>
    );
  if (perms.readOnly) return null;
  return (
    <AssistantCard>
      <AssistantRequest
        feature="publications"
        label="Resumir e sugerir prazo"
        hint="Resumo, providência e prazo sugerido, para você conferir."
        working="Lendo a publicação e conferindo o prazo…"
        running={task.running}
        error={task.error}
        onPress={task.run}
      />
    </AssistantCard>
  );
}

const suggestionLine = ({ title, dueDate, startAt }: PublicationSuggestion) =>
  [cleanAssistantText(title), dueDate ? `vence em ${date(dueDate)}` : startAt && dateTime(startAt)]
    .filter(Boolean)
    .join(' · ');

/** Fechado, só o essencial, para o texto da publicação continuar à vista; aberto, a leitura inteira. */
function Analysis({
  publication: p,
  analysis,
}: {
  publication: PublicationDetail;
  analysis: PublicationAnalysis;
}) {
  const perms = usePerms();
  const [open, setOpen] = useState(false);
  const { actDescription, summary, action, suggestions, attention } = analysis.result;
  const canAssign = !perms.readOnly && p.status === 'RECEIVED' && suggestions.length > 0;
  const more = !!action || attention.length > 0 || suggestions.some(({ reason }) => reason);
  return (
    <AssistantCard
      notes={open ? analysis.notes : []}
      generated={
        analysis.automatic
          ? `Análise automática do Assistente${analysis.at ? `, ${dateTime(analysis.at)}` : ''}. Confira antes de usar.`
          : true
      }
      actions={
        <>
          {canAssign && (
            <Button
              title={suggestions.length > 1 ? 'Adicionar atividades' : 'Adicionar atividade'}
              size="sm"
              onPress={() => router.push(assignHref(p.id, 'assistente'))}
            />
          )}
          {open && (
            <AssistantChatLink about={{ type: 'publication', id: p.id, label: publicationName(p) }}>
              Conversar sobre esta publicação
            </AssistantChatLink>
          )}
        </>
      }
    >
      {!!actDescription && <Text variant="medium">{cleanAssistantText(actDescription)}</Text>}
      {!!summary && (
        <Text selectable={open} numberOfLines={open ? undefined : 3}>
          {cleanAssistantText(summary)}
        </Text>
      )}
      {open && !!action && (
        <Text>
          <Text variant="strong">Providência: </Text>
          {cleanAssistantText(action)}
        </Text>
      )}
      {suggestions.length > 0 && (
        <View style={styles.block}>
          <Text variant="strong">Sugestões para a agenda</Text>
          {suggestions.map((suggestion, index) => (
            <View key={index}>
              <Text>{suggestionLine(suggestion)}</Text>
              {open && !!suggestion.reason && (
                <Text variant="small" tone="muted">
                  {cleanAssistantText(suggestion.reason)}
                </Text>
              )}
            </View>
          ))}
        </View>
      )}
      {open && <AssistantList title="Pontos de atenção" items={attention} />}
      {(more || summary.length > SHORT) && (
        <Button
          title={open ? 'Ver menos' : 'Ver análise completa'}
          variant="link"
          size="sm"
          onPress={() => setOpen(!open)}
          style={styles.toggle}
        />
      )}
    </AssistantCard>
  );
}

/** Resumo que cabe nas três linhas do cartão fechado. */
const SHORT = 130;

const styles = StyleSheet.create({
  block: { gap: space.xs },
  toggle: { alignSelf: 'flex-start', marginLeft: -space.sm },
});
