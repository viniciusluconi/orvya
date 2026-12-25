import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import type { TextInputRef } from '@/components/Field';
import { GlassPressable } from '@/components/Glass';
import { Icon } from '@/components/Icon';
import { Fade } from '@/components/Screen';
import { useBackdrop } from '@/components/Surface';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { RoundAction, WritingBox } from '@/components/WritingBox';
import { useMembers } from '@/features/comum/lookups';
import { useMe } from '@/lib/auth';
import { haptics } from '@/lib/haptics';
import { normalizeText } from '@/lib/text';
import { colors, size, space } from '@/theme';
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
 * Caixa de escrever o comentário, a mesma do Assistente, com a barra de pessoas que aparece ao digitar "@". `onSend` devolve `false`
 * quando o envio falhou, e o texto fica na caixa. O que foi escrito e não enviado continua lá ao voltar para a seção.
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

  const ready = !!draft.text.trim();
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
    <View style={{ backgroundColor: useBackdrop() }}>
      <Fade edge="top" height={space.lg} />
      {mention && <Suggestions members={members} term={mention.term} onChoose={choose} />}
      <View style={styles.bar}>
        <WritingBox
          inputRef={input}
          accessibilityLabel="Novo comentário"
          placeholder="Escreva um comentário"
          value={draft.text}
          onChangeText={type}
          onSelectionChange={({ nativeEvent }) =>
            setDraft((current) => ({ ...current, caret: nativeEvent.selection.end }))
          }
          start={
            <RoundAction
              label="Mencionar um colega"
              disabled={sending}
              onPress={() => {
                if (!mention) change(startMention(draft));
                input.current?.focus();
              }}
            >
              <Text variant="input" maxFontSizeMultiplier={1} style={styles.at}>
                @
              </Text>
            </RoundAction>
          }
          end={
            <RoundAction
              label="Comentar"
              strong={ready}
              disabled={!ready}
              loading={sending}
              onPress={() => void send()}
            >
              <Icon name="arrow-up" size="button" color={ready ? colors.onStrong : colors.subtle} />
            </RoundAction>
          }
        />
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
        <GlassPressable
          key={member.userId}
          height={size.control}
          accessibilityRole="button"
          accessibilityLabel={`Mencionar ${member.name}`}
          onPress={() => onChoose({ id: member.userId, name: member.name })}
          style={styles.person}
          contentStyle={styles.personContent}
        >
          <Avatar name={member.name} size={24} />
          <Text variant="medium" numberOfLines={1}>
            {member.name}
          </Text>
        </GlassPressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  bar: {
    width: '100%',
    maxWidth: size.content,
    alignSelf: 'center',
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  at: { color: colors.action },
  suggestions: { flexGrow: 0, width: '100%', maxWidth: size.content, alignSelf: 'center' },
  people: { gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.xs },
  person: { maxWidth: 260 },
  personContent: {
    flexDirection: 'row',
    gap: space.sm,
    paddingLeft: space.sm + 2,
    paddingRight: space.lg,
  },
  message: { paddingHorizontal: space.lg, paddingVertical: space.md },
});
