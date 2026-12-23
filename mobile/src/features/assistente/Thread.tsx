import { Fragment, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { KeyboardChatScrollView, type KeyboardChatScrollViewRef } from 'react-native-keyboard-controller';
import { Button } from '@/components/Button';
import { useToday } from '@/components/Calendar';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, floatingShadow, radius, size, space } from '@/theme';
import { Answer, type AnswerProps } from './Answer';
import { QuestionBubble } from './QuestionBubble';
import { dayLabel, dayOf } from './time';
import type { Message, Skill } from './types';
import { useKeyboardGap } from './useKeyboardGap';

/** Mensagens à vista ao abrir; as anteriores entram a pedido, para uma conversa longa abrir na hora. */
const WINDOW = 30;
/** Até esta distância do fim, a pessoa está no fim. */
const NEAR_END = 48;
/** Tempo de sobra para a conversa ser medida e rolar até o fim ao abrir. */
const PLACE_LIMIT_MS = 500;

/**
 * As mensagens. A conversa abre no fim e o acompanha enquanto a resposta chega; quando a pessoa sobe para ler, nada se
 * move embaixo do dedo dela até ela voltar ao fim.
 */
export function Thread({
  messages,
  keyOf,
  chatId,
  skills,
  resuming,
  offline,
  notice,
  onDecide,
  onRegenerate,
  onAsk,
}: {
  messages: Message[];
  keyOf: (message: Message) => string;
  skills: Skill[];
  /** Situação da ligação, embaixo da última mensagem. */
  notice: string | null;
} & Pick<AnswerProps, 'chatId' | 'resuming' | 'offline' | 'onDecide' | 'onRegenerate' | 'onAsk'>) {
  const keyboardGap = useKeyboardGap();
  const today = useToday();
  const scroll = useRef<KeyboardChatScrollViewRef>(null);
  const following = useRef(true);
  const dragging = useRef(false);
  const position = useRef({ y: 0, height: 0 });
  const [away, setAway] = useState(false);
  const [placed, setPlaced] = useState(false);
  const [limit, setLimit] = useState(WINDOW);

  const follow = (animated: boolean) => {
    // Com o dedo na tela, quem manda é a pessoa.
    if (following.current && !dragging.current) scroll.current?.scrollToEnd({ animated });
  };
  const toEnd = () => {
    following.current = true;
    setAway(false);
    scroll.current?.scrollToEnd({ animated: true });
  };

  // A conversa nunca fica escondida, mesmo se a medida do conteúdo não vier.
  useEffect(() => {
    const timer = setTimeout(() => setPlaced(true), PLACE_LIMIT_MS);
    return () => clearTimeout(timer);
  }, []);

  const questions = messages.filter((message) => message.role === 'USER').length;
  useEffect(() => {
    // Quem pergunta quer ver a resposta, mesmo que estivesse lendo mais acima.
    following.current = true;
  }, [questions]);

  const onScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement, contentInset } = nativeEvent;
    const distance =
      contentSize.height + (contentInset?.bottom ?? 0) - layoutMeasurement.height - contentOffset.y;
    const before = position.current;
    position.current = { y: contentOffset.y, height: contentSize.height };
    if (distance < NEAR_END) following.current = true;
    // Só a pessoa sobe a conversa: a tela só desce.
    else if (contentOffset.y < before.y - 1 && contentSize.height >= before.height) following.current = false;
    setAway(!following.current);
  };

  const first = Math.max(0, messages.length - limit);
  const manyDays = new Set(messages.map((message) => dayOf(message.createdAt)).filter(Boolean)).size > 1;
  const skillOf = (index: number) => {
    const question = messages.slice(0, index).findLast((message) => message.role === 'USER');
    return question?.skill ? (skills.find((skill) => skill.id === question.skill)?.label ?? null) : null;
  };

  return (
    <View style={[styles.fill, !placed && styles.hidden]}>
      <KeyboardChatScrollView
        ref={scroll}
        testID="conversa"
        keyboardLiftBehavior="whenAtEnd"
        offset={keyboardGap}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        // As mensagens anteriores entram acima do que a pessoa lê. O botão que as traz não serve de referência.
        maintainVisibleContentPosition={{ minIndexForVisible: first > 0 ? 1 : 0 }}
        scrollEventThrottle={32}
        onScroll={onScroll}
        onScrollBeginDrag={() => {
          dragging.current = true;
        }}
        onScrollEndDrag={() => {
          dragging.current = false;
        }}
        onLayout={() => follow(false)}
        onContentSizeChange={() => {
          follow(placed);
          if (!placed) requestAnimationFrame(() => setPlaced(true));
        }}
        contentContainerStyle={styles.content}
      >
        {first > 0 && (
          <Button
            title="Mostrar mensagens anteriores"
            variant="link"
            size="sm"
            onPress={() => setLimit(limit + WINDOW)}
            style={styles.earlier}
          />
        )}
        {messages.slice(first).map((message, n) => {
          const index = first + n;
          const day = dayOf(message.createdAt);
          const newDay = manyDays && !!day && (index === 0 || day !== dayOf(messages[index - 1].createdAt));
          const last = index === messages.length - 1;
          return (
            <Fragment key={keyOf(message)}>
              {newDay && (
                <Text variant="small" tone="muted" align="center" accessibilityRole="header">
                  {dayLabel(day, today)}
                </Text>
              )}
              {message.role === 'USER' ? (
                <QuestionBubble message={message} skills={skills} />
              ) : (
                <Answer
                  message={message}
                  chatId={chatId}
                  last={last}
                  skill={skillOf(index)}
                  resuming={last ? resuming : null}
                  offline={last && offline}
                  onDecide={last ? onDecide : undefined}
                  onRegenerate={last ? onRegenerate : undefined}
                  onAsk={last ? onAsk : undefined}
                />
              )}
            </Fragment>
          );
        })}
        {!!notice && (
          <Text variant="small" tone="muted" accessibilityLiveRegion="polite">
            {notice}
          </Text>
        )}
      </KeyboardChatScrollView>
      {away && (
        <View style={styles.latest} pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Ir para o fim da conversa"
            hitSlop={6}
            onPress={toEnd}
            style={({ pressed }) => [styles.latestButton, pressed && { backgroundColor: colors.neutral }]}
          >
            <Icon name="arrow-down" size={18} />
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // Até a conversa estar no fim, para a pessoa não ver o começo dela passar.
  hidden: { opacity: 0 },
  content: {
    width: '100%',
    maxWidth: size.content,
    alignSelf: 'center',
    gap: space.xxl,
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
    paddingBottom: space.xxl,
  },
  earlier: { alignSelf: 'center' },
  latest: { position: 'absolute', left: 0, right: 0, bottom: space.md, alignItems: 'center' },
  latestButton: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    backgroundColor: colors.background,
    ...floatingShadow,
  },
});
