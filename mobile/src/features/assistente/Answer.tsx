import { Fragment, memo, useState } from 'react';
import { Pressable, Share, StyleSheet, View } from 'react-native';
import { Button, IconButton } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { time } from '@/lib/format';
import { colors, radius, size, space } from '@/theme';
import { ActivityCard } from './ActivityCard';
import { ApprovalCard } from './ApprovalCard';
import { cleanAssistantText } from './cleanText';
import { CopyButton } from './CopyButton';
import { DocumentCard } from './DocumentCard';
import { NO_ANSWER } from './errors';
import { Markdown } from './MarkdownView';
import { settleMarkdown } from './markdown';
import { markdownToText } from './markdownOutput';
import {
  activityOf,
  answerText,
  approvalsOf,
  followUps,
  isActivity,
  isDocument,
  pendingOf,
  toSegments,
  type Activity,
} from './message';
import { messageSources, splitSources } from './sources';
import { SourcesSheet } from './SourcesSheet';
import { RunningStep, SHOW_TIME_FROM, Steps, useSeconds } from './StepList';
import { toSteps } from './steps';
import { Thinking } from './Thinking';
import type { Decision, Message } from './types';

export interface AnswerProps {
  message: Message;
  chatId: string | null;
  /** Última mensagem da conversa: só ela pode ser refeita e traz sugestões. */
  last: boolean;
  /** Nome da habilidade pedida na pergunta. */
  skill: string | null;
  /** O que ele faz depois de a pessoa responder aos cartões. */
  resuming: string | null;
  /** Sem internet: os cartões esperam ela voltar. */
  offline: boolean;
  /** Responde aos cartões; ausente para quem não pode. */
  onDecide?: (messageId: string, decisions: Decision[]) => void;
  onRegenerate?: () => void;
  /** Envia uma das continuações sugeridas. */
  onAsk?: (question: string) => void;
}

/**
 * Resposta do Assistente: as etapas, o texto, as alterações que esperam a pessoa, o que ele propõe criar, os documentos,
 * as fontes, as ações e, na última, as continuações.
 */
export const Answer = memo(function Answer({
  message,
  chatId,
  last,
  skill,
  resuming,
  offline,
  onDecide,
  onRegenerate,
  onAsk,
}: AnswerProps) {
  const live = message.status === 'STREAMING';
  /** O texto acaba no meio de uma frase, e às vezes de um destaque: ainda chega, foi interrompido ou falhou. */
  const partial = message.status !== 'OK';
  const segments = toSegments(message.parts);
  const pending = pendingOf(message);
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const [wasLive, setWasLive] = useState(live);
  // Terminada a resposta (gravou, pediu outra confirmação ou a decisão não foi aceita), as escolhas recomeçam.
  if (live !== wasLive) {
    setWasLive(live);
    if (!live) setChoices({});
  }
  /** Com mais de uma alteração, as escolhas seguem juntas quando todas tiverem resposta. */
  const choose = (callId: string, approved: boolean) => {
    const next = { ...choices, [callId]: approved };
    setChoices(next);
    if (pending.every((approval) => approval.callId in next))
      onDecide?.(
        message.id,
        pending.map((approval) => ({ callId: approval.callId, approved: next[approval.callId] })),
      );
  };

  const firstTools = segments[0]?.kind === 'tools' ? 0 : -1;
  /** Só o texto que fecha a mensagem é a resposta: antes de uma consulta, ele é um comentário do meio do caminho. */
  const answerAt = segments.at(-1)?.kind === 'text' ? segments.length - 1 : -1;
  const sources = messageSources(message);
  const text = answerText(message);
  const plainAnswer = () => markdownToText(cleanAssistantText(partial ? settleMarkdown(text) : text));
  // Refazer uma resposta que já gravou alguma coisa repetiria a alteração.
  const regenerate = approvalsOf(message).some((approval) => approval.state === 'done')
    ? undefined
    : onRegenerate;
  const suggestions =
    last && onAsk && message.status === 'OK' && !pending.length ? followUps(message, sources) : [];

  return (
    <View style={styles.answer}>
      {!!skill && firstTools < 0 && <Steps steps={[]} skill={skill} live={live} />}
      {segments.map((segment, index) => (
        <Fragment key={index}>
          {segment.kind === 'tools' && (
            <Steps
              steps={toSteps(segment.tools, live)}
              skill={index === firstTools ? skill : null}
              live={live}
            />
          )}
          {segment.kind === 'text' && (
            <View style={styles.text}>
              {index === answerAt && (
                <Text
                  variant="smallStrong"
                  tone="muted"
                  accessibilityRole="header"
                  accessibilityLabel={`Resposta do Assistente, ${time(message.createdAt)}`}
                >
                  Resposta
                </Text>
              )}
              <Markdown
                text={cleanAssistantText(splitSources(segment.text).text)}
                partial={partial && index === segments.length - 1}
              />
            </View>
          )}
          {segment.kind === 'approval' && (
            <ApprovalCard
              tool={segment.name}
              approval={segment.approval}
              choice={choices[segment.approval.callId ?? '']}
              sending={live}
              disabled={live || offline || !segment.approval.callId}
              onChoose={onDecide && ((approved) => choose(segment.approval.callId ?? '', approved))}
            />
          )}
        </Fragment>
      ))}
      {live && <Working activity={activityOf(message, resuming)} progress={text.length} />}
      {message.proposals.map((proposal, index) =>
        isDocument(proposal) ? (
          <DocumentCard key={index} document={proposal} createdAt={message.createdAt} chatId={chatId} />
        ) : isActivity(proposal) ? (
          <ActivityCard key={index} proposal={proposal} messageId={message.id} position={index} live={live} />
        ) : null,
      )}
      {message.status === 'STOPPED' && (
        <Text variant="small" tone="muted">
          Resposta interrompida.
        </Text>
      )}
      {message.status === 'FAILED' && (
        <Banner
          tone="danger"
          action={last && regenerate ? { label: 'Tentar de novo', onPress: regenerate } : undefined}
        >
          {message.failure ?? NO_ANSWER}
        </Banner>
      )}
      {!live && <SourcesButton sources={sources} />}
      {!live && message.status !== 'FAILED' && (!!text || (last && !!regenerate)) && (
        <View style={styles.actions}>
          {!!text && (
            <>
              <CopyButton label="Copiar resposta" text={plainAnswer} message="Resposta copiada." />
              <IconButton
                icon="share-alt"
                label="Compartilhar resposta"
                color={colors.muted}
                iconSize={18}
                onPress={() => void Share.share({ message: plainAnswer() }).catch(() => undefined)}
              />
            </>
          )}
          {last && regenerate && (
            <IconButton
              icon="sync-alt"
              label="Refazer a resposta"
              color={colors.muted}
              iconSize={18}
              onPress={regenerate}
            />
          )}
        </View>
      )}
      {suggestions.length > 0 && (
        <View style={styles.suggestions}>
          <Text variant="smallStrong" tone="muted" accessibilityRole="header">
            Sugestões
          </Text>
          <Text>Quer continuar com alguma dessas sugestões?</Text>
          {suggestions.map((suggestion) => (
            <Pressable
              key={suggestion}
              accessibilityRole="button"
              onPress={() => onAsk?.(suggestion)}
              style={({ pressed }) => [styles.suggestion, pressed && { backgroundColor: colors.pressed }]}
            >
              <Text style={styles.suggestionText}>{suggestion}</Text>
              <View style={styles.arrow}>
                <Icon name="arrow-up" size={16} color={colors.primaryPressed} />
              </View>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
});

/** O que ele faz agora, embaixo do que já chegou. */
function Working({ activity, progress }: { activity: Activity; progress: number }) {
  if (activity.kind === 'thinking') return <Thinking />;
  if (activity.kind === 'working') return <RunningStep key={activity.label} label={activity.label} />;
  // Recomeça a contar a cada trecho que chega: só aparece quando o texto para.
  return activity.kind === 'writing' ? <Stalled key={progress} /> : null;
}

function Stalled() {
  const seconds = useSeconds();
  if (seconds < SHOW_TIME_FROM) return null;
  return <RunningStep label="Trabalhando na resposta" since={SHOW_TIME_FROM} />;
}

function SourcesButton({ sources }: { sources: ReturnType<typeof messageSources> }) {
  const [open, setOpen] = useState(false);
  if (!sources.length) return null;
  return (
    <>
      <Button
        title={`Ver fontes (${sources.length})`}
        size="sm"
        variant="neutral"
        icon="globe"
        accessibilityLabel={`Ver fontes, ${sources.length}`}
        onPress={() => setOpen(true)}
        style={styles.sources}
      />
      <SourcesSheet sources={sources} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  answer: { gap: space.md },
  text: { gap: space.xs },
  sources: { alignSelf: 'flex-start' },
  actions: { flexDirection: 'row', gap: space.xs, marginLeft: -space.sm },
  suggestions: { gap: space.sm, paddingTop: space.sm },
  suggestion: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: size.touch + 8,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sheet,
    borderCurve: 'continuous',
  },
  suggestionText: { flex: 1 },
  arrow: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.chip,
    backgroundColor: colors.primarySoft,
  },
});
