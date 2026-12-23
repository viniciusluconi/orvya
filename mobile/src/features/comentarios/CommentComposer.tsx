import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { IconButton } from '@/components/Button';
import { FieldFrame, type TextInputRef } from '@/components/Field';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { useMembers } from '@/features/comum/lookups';
import { useMe } from '@/lib/auth';
import { haptics } from '@/lib/haptics';
import { normalizeText } from '@/lib/text';
import { colors, fonts, hairline, radius, size, space, typography } from '@/theme';
import {
  editDraft,
  EMPTY_DRAFT,
  insertMention,
  mentionAt,
  mentionedIds,
  startMention,
  type Draft,
} from './mentions';

const MAX_LENGTH = 5000;
const MAX_SUGGESTIONS = 8;

/**
 * Campo de escrever o comentário, com a barra de pessoas que aparece ao digitar "@". `onSend` devolve `false` quando o
 * envio falhou, e o texto fica no campo. O que foi escrito e não enviado continua lá ao voltar para a seção.
 */
export function CommentComposer({
  draftKey,
  onSend,
}: {
  draftKey: readonly unknown[];
  onSend: (text: string, mentions: string[]) => Promise<boolean>;
}) {
  const client = useQueryClient();
  const toast = useToast();
  // Carregadas já na abertura, para a barra não esperar no primeiro "@".
  const members = useMembers();
  const [draft, setDraft] = useState(() => client.getQueryData<Draft>(draftKey) ?? EMPTY_DRAFT);
  const [focused, setFocused] = useState(false);
  const [sending, setSending] = useState(false);
  const input = useRef<TextInputRef>(null);
  const running = useRef(false);
  const warning = useRef<number>(undefined);

  const change = (next: Draft) => {
    setDraft(next);
    client.setQueryData(draftKey, next);
  };
  const type = (text: string) => {
    if (running.current) return;
    if (text.length > MAX_LENGTH) {
      warning.current = toast.error(`O comentário deve ter no máximo ${MAX_LENGTH} caracteres.`, {
        id: warning.current,
      });
      return;
    }
    change(editDraft(draft, text));
  };
  const send = async () => {
    const text = draft.text.trim();
    if (!text || running.current) return;
    running.current = true;
    haptics.tap();
    setSending(true);
    // Quem sai da seção e volta durante o envio encontra o campo vazio, e não um texto que já está indo.
    client.removeQueries({ queryKey: draftKey });
    const sent = await onSend(text, mentionedIds(draft));
    running.current = false;
    setSending(false);
    change(sent ? EMPTY_DRAFT : draft);
  };

  const mention = sending ? null : mentionAt(draft);
  const choose = (person: { id: string; name: string }) => {
    if (!mention) return;
    const next = insertMention(draft, mention, person);
    if (next.text.length > MAX_LENGTH) {
      toast.error('A menção ultrapassa o limite do comentário.');
      return;
    }
    haptics.selection();
    change(next);
    input.current?.focus();
  };
  return (
    <View style={styles.composer}>
      {mention && <Suggestions members={members} term={mention.term} onChoose={choose} />}
      <View style={styles.bar}>
        <FieldFrame focused={focused} style={styles.frame}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Mencionar um colega"
            disabled={sending}
            hitSlop={3}
            onPress={() => {
              if (!mention) change(startMention(draft));
              input.current?.focus();
            }}
            style={({ pressed }) => [styles.at, pressed && { backgroundColor: colors.neutralPressed }]}
          >
            <Text variant="heading" tone="muted" maxFontSizeMultiplier={1.2} style={styles.atText}>
              @
            </Text>
          </Pressable>
          <TextInput
            ref={input}
            accessibilityLabel="Novo comentário"
            placeholder="Escreva um comentário"
            placeholderTextColor={colors.muted}
            selectionColor={colors.primary}
            maxFontSizeMultiplier={1.4}
            multiline
            value={draft.text}
            onChangeText={type}
            onSelectionChange={({ nativeEvent }) =>
              setDraft((current) => ({ ...current, caret: nativeEvent.selection.end }))
            }
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={styles.input}
          />
          <IconButton
            icon="paper-plane"
            label="Comentar"
            color={colors.primary}
            loading={sending}
            disabled={!draft.text.trim()}
            onPress={() => void send()}
            style={styles.send}
          />
        </FieldFrame>
      </View>
    </View>
  );
}

/** Colegas ativos para mencionar. A própria pessoa fica de fora: o servidor não avisa quem escreveu. */
function Suggestions({
  members: { query, active },
  term,
  onChoose,
}: {
  members: ReturnType<typeof useMembers>;
  term: string;
  onChoose: (person: { id: string; name: string }) => void;
}) {
  const me = useMe();
  const wanted = normalizeText(term);
  const people = active
    .filter((member) => member.userId !== me.user.id && normalizeText(member.name).includes(wanted))
    .slice(0, MAX_SUGGESTIONS);
  if (!people.length) {
    // Um "@" seguido de uma frase não é mais a procura de um nome.
    if (query.data && /\s/.test(term)) return null;
    return (
      <View style={styles.suggestions}>
        <Text tone="muted" style={styles.message}>
          {query.data
            ? 'Nenhuma pessoa encontrada.'
            : query.error
              ? 'Não foi possível carregar as pessoas.'
              : 'Carregando pessoas…'}
        </Text>
      </View>
    );
  }
  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="always"
      showsHorizontalScrollIndicator={false}
      style={styles.suggestions}
      contentContainerStyle={styles.people}
    >
      {people.map((member) => (
        <Pressable
          key={member.userId}
          accessibilityRole="button"
          accessibilityLabel={`Mencionar ${member.name}`}
          onPress={() => onChoose({ id: member.userId, name: member.name })}
          style={({ pressed }) => [styles.person, pressed && { backgroundColor: colors.neutralPressed }]}
        >
          <Avatar name={member.name} size={24} />
          <Text variant="medium" numberOfLines={1}>
            {member.name}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  composer: {
    borderTopWidth: hairline,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
  },
  bar: {
    width: '100%',
    maxWidth: size.content,
    alignSelf: 'center',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  frame: { alignItems: 'flex-end' },
  // Uma linha com a altura dos campos; depois de seis linhas, o texto rola.
  input: {
    flex: 1,
    minWidth: 0,
    maxHeight: 152,
    paddingHorizontal: space.xs,
    paddingTop: 11,
    paddingBottom: 11,
    fontFamily: fonts.regular,
    fontSize: typography.input.fontSize,
    lineHeight: 22,
    color: colors.text,
  },
  send: { margin: 3 },
  at: {
    width: 38,
    height: 38,
    margin: 3,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  atText: { fontFamily: fonts.regular },
  suggestions: {
    flexGrow: 0,
    width: '100%',
    maxWidth: size.content,
    alignSelf: 'center',
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
  },
  people: { gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: size.touch,
    maxWidth: 260,
    paddingLeft: space.sm + 2,
    paddingRight: space.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.neutral,
  },
  message: { paddingHorizontal: space.lg, paddingVertical: space.md },
});
