import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { KeyboardChatScrollView } from 'react-native-keyboard-controller';
import { Button } from '@/components/Button';
import { AssistantSymbol } from '@/components/Logo';
import { Text } from '@/components/Text';
import { useMe } from '@/lib/auth';
import { size, space } from '@/theme';
import { Caution } from './Caution';
import { SuggestionList } from './SuggestionList';
import { SHOWN, type Suggestion } from './suggestions';
import { useKeyboardGap } from './useKeyboardGap';

/** Conversa nova: a saudação no meio e, logo acima da caixa, o que dá para pedir. */
export function Start({
  suggestions,
  note,
  typing,
  onChoose,
  bottom,
}: {
  suggestions: Suggestion[];
  /** Saldo de créditos. */
  note: string | null;
  /** Já há texto na caixa: a saudação desce, para o teclado não a empurrar para trás do cabeçalho. */
  typing?: boolean;
  onChoose: (suggestion: Suggestion) => void;
  /** Altura da caixa de mensagem, que flutua sobre o fim da tela. */
  bottom: number;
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
      contentContainerStyle={[styles.content, { paddingBottom: bottom + space.md }]}
    >
      <View style={[styles.hello, typing && styles.low]}>
        <AssistantSymbol size={44} />
        <Text variant="title" align="center" accessibilityRole="header">
          {`Como posso ajudar${first ? `, ${first}` : ''}?`}
        </Text>
        {!!note && (
          <Text variant="small" tone="muted" align="center">
            {note}
          </Text>
        )}
      </View>
      {visible.length > 0 && (
        <SuggestionList
          labels={visible.map(({ label }) => label)}
          onChoose={(index) => onChoose(visible[index])}
        />
      )}
      {suggestions.length > SHOWN && (
        <Button
          title={all ? 'Mostrar menos' : 'Mostrar mais sugestões'}
          variant="neutral"
          size="sm"
          hug
          onPress={() => setAll(!all)}
        />
      )}
      <Caution align="center" />
    </KeyboardChatScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: {
    flexGrow: 1,
    gap: space.md,
    width: '100%',
    maxWidth: size.content,
    alignSelf: 'center',
    paddingHorizontal: space.lg,
  },
  hello: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    paddingVertical: space.xxl,
  },
  low: { justifyContent: 'flex-end', paddingBottom: 56 },
});
