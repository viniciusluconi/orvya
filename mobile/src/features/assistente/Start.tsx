import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { KeyboardChatScrollView } from 'react-native-keyboard-controller';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { AssistantSymbol } from '@/components/Logo';
import { Text } from '@/components/Text';
import { useMe } from '@/lib/auth';
import { colors, hairline, size, space } from '@/theme';
import { SHOWN, type Suggestion } from './suggestions';
import { useKeyboardGap } from './useKeyboardGap';

/** Conversa nova: a saudação no meio e, logo acima da caixa, o que dá para pedir. */
export function Start({
  suggestions,
  note,
  onChoose,
}: {
  suggestions: Suggestion[];
  /** Saldo de créditos. */
  note: string | null;
  onChoose: (suggestion: Suggestion) => void;
}) {
  const keyboardGap = useKeyboardGap();
  const me = useMe();
  const [all, setAll] = useState(false);
  const [first] = me.user.name.trim().split(/\s+/);
  const visible = all ? suggestions : suggestions.slice(0, SHOWN);
  return (
    <KeyboardChatScrollView
      style={styles.fill}
      offset={keyboardGap}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      contentContainerStyle={styles.content}
    >
      <View style={styles.hello}>
        <AssistantSymbol size={36} />
        <Text variant="title" align="center" accessibilityRole="header">
          {`Como posso ajudar${first ? `, ${first}` : ''}?`}
        </Text>
        {!!note && (
          <Text variant="small" tone="muted" align="center">
            {note}
          </Text>
        )}
      </View>
      {visible.map((suggestion, index) => (
        <Pressable
          key={suggestion.label}
          accessibilityRole="button"
          onPress={() => onChoose(suggestion)}
          style={({ pressed }) => [
            styles.suggestion,
            index > 0 && styles.divided,
            pressed && { backgroundColor: colors.pressed },
          ]}
        >
          <Icon name="comment-alt" size={16} color={colors.muted} />
          <Text style={styles.label}>{suggestion.label}</Text>
        </Pressable>
      ))}
      {suggestions.length > SHOWN && (
        <Button
          title={all ? 'Mostrar menos' : 'Mostrar mais sugestões'}
          variant="link"
          size="sm"
          onPress={() => setAll(!all)}
          style={styles.more}
        />
      )}
    </KeyboardChatScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: {
    flexGrow: 1,
    width: '100%',
    maxWidth: size.content,
    alignSelf: 'center',
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
  hello: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    paddingVertical: space.xxl,
  },
  suggestion: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: size.touch,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
  },
  divided: { borderTopWidth: hairline, borderTopColor: colors.border },
  label: { flex: 1 },
  more: { alignSelf: 'center' },
});
