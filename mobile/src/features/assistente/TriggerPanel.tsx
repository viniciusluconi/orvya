import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useKeyboardState } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton } from '@/components/Button';
import { Text } from '@/components/Text';
import { useChatConfig } from './api';
import { assistantError } from './errors';
import { DeepRow, MentionRow, PickerMessage, SkillRow, useMentionSearch } from './PickerRows';
import { MENTIONS } from './RecordChip';
import { matchSkills, type Trigger } from './triggers';
import type { Mention, MentionType, Skill } from './types';
import { colors, floatingShadow, hairline, radius, space } from '@/theme';

/** O que divide a tela com a lista, além da caixa e do teclado: a barra do alto, o título da lista e o aviso do fim. */
const AROUND = 150;
/** Nunca menos que isto: uma linha e o começo da próxima, que mostra que a lista rola. */
const LIST_MIN = 88;

/** Lista que aparece acima da caixa enquanto a pessoa digita "@" ou "/". */
export function TriggerPanel({
  boxHeight,
  trigger,
  chosen,
  onMention,
  onSkill,
  onDeep,
  onClose,
}: {
  /** Altura da caixa, que cresce com o texto. */
  boxHeight: number;
  trigger: Trigger;
  chosen: Mention[];
  onMention: (mention: Mention) => void;
  onSkill: (skill: Skill) => void;
  onDeep: () => void;
  onClose: () => void;
}) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardState((state) => (state.isVisible ? state.height : insets.bottom));
  const room = height - insets.top - keyboard - boxHeight - AROUND;
  const mention = trigger.kind === 'mention';
  return (
    <View style={styles.panel}>
      <View style={styles.head}>
        <Text variant="smallStrong" tone="muted" accessibilityRole="header" style={styles.title}>
          {mention ? 'Citar um item do Orvya' : 'Habilidades'}
        </Text>
        <IconButton
          icon="times"
          label="Fechar a lista"
          size={32}
          iconSize={14}
          color={colors.muted}
          onPress={onClose}
        />
      </View>
      <ScrollView
        style={{ maxHeight: Math.max(LIST_MIN, Math.min(room, height * 0.4)) }}
        keyboardShouldPersistTaps="always"
        keyboardDismissMode="none"
      >
        {mention ? (
          <Mentions query={trigger.query} chosen={chosen} onChoose={onMention} />
        ) : (
          <Skills query={trigger.query} onSkill={onSkill} onDeep={onDeep} />
        )}
      </ScrollView>
    </View>
  );
}

function Mentions({
  query,
  chosen,
  onChoose,
}: {
  query: string;
  chosen: Mention[];
  onChoose: (mention: Mention) => void;
}) {
  const { found, message, error } = useMentionSearch(query, null, chosen, true);
  if (error) return <PickerMessage>{assistantError(error)}</PickerMessage>;
  if (!found.length) return <PickerMessage>{message}</PickerMessage>;
  const types = [...new Set(found.map((mention) => mention.type))] satisfies MentionType[];
  return types.map((type) => (
    <View key={type}>
      <Text variant="tiny" tone="muted" accessibilityRole="header" style={styles.group}>
        {MENTIONS[type].plural}
      </Text>
      {found
        .filter((mention) => mention.type === type)
        .map((mention) => (
          <MentionRow key={mention.id} mention={mention} onPress={() => onChoose(mention)} />
        ))}
    </View>
  ));
}

function Skills({
  query,
  onSkill,
  onDeep,
}: {
  query: string;
  onSkill: (skill: Skill) => void;
  onDeep: () => void;
}) {
  const { data, isPending } = useChatConfig(true);
  const matches = matchSkills(data?.skills ?? [], query);
  if (!matches.deep && !matches.skills.length)
    return <PickerMessage>{isPending ? 'Buscando…' : `Nenhuma habilidade com “${query}”.`}</PickerMessage>;
  return (
    <>
      {matches.deep && <DeepRow selected={false} onPress={onDeep} />}
      {matches.skills.map((skill) => (
        <SkillRow key={skill.id} skill={skill} onPress={() => onSkill(skill)} />
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  panel: {
    marginBottom: space.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sheet,
    borderCurve: 'continuous',
    backgroundColor: colors.background,
    overflow: 'hidden',
    ...floatingShadow,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: space.lg,
    paddingRight: space.xs,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
  },
  title: { flex: 1 },
  group: { paddingHorizontal: space.lg, paddingTop: space.sm, textTransform: 'uppercase' },
});
