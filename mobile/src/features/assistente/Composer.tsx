import { useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { Keyboard, Pressable, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { IconButton } from '@/components/Button';
import type { TextInputRef } from '@/components/Field';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { showMenu } from '@/lib/dialogs';
import { pickDocuments, pickPhotos, takePhoto, type PickedFile } from '@/lib/files';
import { colors, fonts, radius, space, typography } from '@/theme';
import { AttachedFiles } from './AttachedFiles';
import { ACCEPT, checkFiles, isPhoto, MAX_FILES, roomFor } from './attachments';
import type { Question } from './conversationState';
import { addMention, canSend, MAX_LENGTH, MAX_MENTIONS } from './draft';
import { shrinkPhoto } from './readFile';
import { MENTIONS, RecordChip, skillIcon } from './RecordChip';
import { SkillsSheet } from './SkillsSheet';
import { TriggerPanel } from './TriggerPanel';
import { DEEP, triggerAt, withoutTrigger } from './triggers';
import type { MentionType, Skill } from './types';

/** O mesmo limite do `Text` do app. */
const FONT_SCALE_MAX = 1.4;

type Source = 'camera' | 'photos' | 'files';
const PICK = {
  camera: () => takePhoto(),
  photos: () => pickPhotos(),
  files: () => pickDocuments({ accept: ACCEPT }),
};

export interface ComposerProps {
  draft: Question;
  onChange: Dispatch<SetStateAction<Question>>;
  inputRef: RefObject<TextInputRef | null>;
  mentionTypes: MentionType[];
  /** Não dá para perguntar agora. O motivo está no aviso do alto da tela. */
  blocked: boolean;
  offline: boolean;
  /** A conversa ainda não chegou: dá para escrever, e o envio espera. */
  loading: boolean;
  answering: boolean;
  onSend: (question: Question) => void;
  onStop: () => void;
  /** Abre a escolha de registros, de todos os tipos ou de um só. */
  onCite: (type: MentionType | null) => void;
  /** Habilidade escolhida na folha. */
  onApplySkill: (skill: Skill) => void;
  /** Habilidade escolhida digitando "/": já está na caixa, e falta citar o registro que ela pede. */
  onSkillTyped: (skill: Skill) => void;
}

/**
 * Caixa de mensagem: o texto, os registros citados com @, a habilidade, os anexos e a análise profunda. "@" e "/"
 * digitados abrem a lista logo acima dela; o "+" e a maleta fazem o mesmo para quem não conhece os atalhos.
 */
export function Composer({
  draft,
  onChange,
  inputRef,
  mentionTypes,
  blocked,
  offline,
  loading,
  answering,
  onSend,
  onStop,
  onCite,
  onApplySkill,
  onSkillTyped,
}: ComposerProps) {
  const toast = useToast();
  const { height, fontScale } = useWindowDimensions();
  const [boxHeight, setBoxHeight] = useState(0);
  const [focused, setFocused] = useState(false);
  const [caret, setCaret] = useState(draft.content.length);
  /** Começo do "@" ou do "/" cuja lista a pessoa fechou. */
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [choosingSkill, setChoosingSkill] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const { content, mentions, skill, deep, files } = draft;
  const full = mentions.length >= MAX_MENTIONS;

  // A caixa esvazia ao enviar, e o cursor guardado ficaria além do fim do texto.
  const position = Math.min(caret, content.length);
  const typed = triggerAt(content, position);
  if (!typed && dismissed !== null) setDismissed(null);
  const allowed = typed?.kind === 'mention' ? !full && mentionTypes.length > 0 : !skill;
  const trigger = focused && typed && allowed && typed.start !== dismissed ? typed : null;

  const change = (patch: Partial<Question>) => onChange((current) => ({ ...current, ...patch }));
  const write = (next: string) => {
    // O iPhone informa o cursor só depois do texto: até lá, vale a conta.
    setCaret(Math.max(0, position + next.length - content.length));
    change({ content: next });
  };

  const attach = async (source: Source) => {
    setAttaching(true);
    try {
      const picked = await PICK[source]();
      const photos = picked.filter(isPhoto).length;
      const ready: PickedFile[] = [];
      for (const file of picked) {
        const room = roomFor([...files, ...ready]) / Math.max(1, photos - ready.filter(isPhoto).length);
        ready.push(isPhoto(file) ? await shrinkPhoto(file, room) : file);
      }
      const { accepted, error } = checkFiles(files, ready);
      if (error) toast.error(error);
      if (accepted.length) onChange((current) => ({ ...current, files: [...current.files, ...accepted] }));
    } catch {
      toast.error('Não foi possível abrir o arquivo escolhido. Tente de novo.');
    } finally {
      setAttaching(false);
    }
  };

  const more = () => {
    const noRoom = files.length >= MAX_FILES;
    showMenu([
      { label: 'Tirar foto', disabled: noRoom, onPress: () => void attach('camera') },
      { label: 'Escolher da galeria', disabled: noRoom, onPress: () => void attach('photos') },
      { label: 'Escolher arquivo', disabled: noRoom, onPress: () => void attach('files') },
      {
        label: 'Escolher processo ou cliente',
        hidden: !mentionTypes.length,
        disabled: full,
        onPress: () => onCite(null),
      },
      {
        label: deep ? 'Desligar a análise profunda' : DEEP.label,
        onPress: () => change({ deep: !deep }),
      },
    ]);
  };

  const ready = !blocked && !offline && !loading && !attaching && canSend(draft);
  return (
    <View>
      {trigger && (
        <TriggerPanel
          boxHeight={boxHeight}
          trigger={trigger}
          chosen={mentions}
          onMention={(mention) => {
            onChange((current) =>
              addMention({ ...current, content: withoutTrigger(current.content, trigger) }, mention),
            );
            setCaret(trigger.start);
          }}
          onSkill={(chosen) => {
            change({ content: withoutTrigger(content, trigger), skill: chosen });
            setCaret(trigger.start);
            onSkillTyped(chosen);
          }}
          onDeep={() => {
            change({ content: withoutTrigger(content, trigger), deep: true });
            setCaret(trigger.start);
          }}
          onClose={() => setDismissed(trigger.start)}
        />
      )}
      <View
        onLayout={({ nativeEvent }) => setBoxHeight(nativeEvent.layout.height)}
        style={[styles.box, focused && styles.focused, blocked && styles.blocked]}
      >
        <AttachedFiles
          files={files}
          onRemove={(file) => change({ files: files.filter((other) => other !== file) })}
        />
        {(!!skill || mentions.length > 0) && (
          <View style={styles.chips}>
            {skill && (
              <RecordChip
                highlighted
                icon={skillIcon(skill.id)}
                label={`/${skill.label}`}
                removeLabel={`Tirar a habilidade ${skill.label}`}
                onRemove={() => change({ skill: null })}
              />
            )}
            {mentions.map((mention) => {
              const label = mention.label || MENTIONS[mention.type].label;
              return (
                <RecordChip
                  key={`${mention.type}:${mention.id}`}
                  icon={MENTIONS[mention.type].icon}
                  label={label}
                  removeLabel={`Tirar ${label}`}
                  onRemove={() => change({ mentions: mentions.filter((other) => other !== mention) })}
                />
              );
            })}
          </View>
        )}
        <TextInput
          ref={inputRef}
          testID="caixa"
          multiline
          accessibilityLabel="Mensagem para o Assistente"
          placeholder={
            blocked
              ? 'O Assistente não está disponível agora.'
              : (skill?.placeholder ?? 'Digite sua mensagem ou use / para habilidades')
          }
          placeholderTextColor={colors.muted}
          selectionColor={colors.primary}
          maxFontSizeMultiplier={FONT_SCALE_MAX}
          maxLength={MAX_LENGTH}
          editable={!blocked}
          value={content}
          onChangeText={write}
          onSelectionChange={({ nativeEvent: { selection } }) => setCaret(selection.end)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[
            styles.input,
            // Duas linhas, as da dica, para a caixa não encolher na primeira letra; cresce até umas seis, e depois rola.
            {
              minHeight: typography.input.lineHeight * 2 * Math.min(fontScale, FONT_SCALE_MAX) + space.lg,
              maxHeight: Math.min(150, height * 0.2) * Math.min(fontScale, FONT_SCALE_MAX),
            },
          ]}
        />
        <View style={styles.tools}>
          <IconButton
            icon="plus"
            label="Mais opções"
            iconSize={24}
            loading={attaching}
            disabled={blocked}
            onPress={more}
          />
          <IconButton
            icon="briefcase"
            label="Habilidades"
            iconSize={22}
            disabled={blocked || !!skill}
            onPress={() => {
              Keyboard.dismiss();
              setChoosingSkill(true);
            }}
          />
          {deep && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Desligar a análise profunda"
              hitSlop={8}
              onPress={() => change({ deep: false })}
              style={styles.deep}
            >
              <Icon name="layer-group" size={14} color={colors.primaryPressed} />
              <Text variant="small" numberOfLines={1} style={styles.deepText}>
                {DEEP.label}
              </Text>
              <Icon name="times" size={12} color={colors.primaryPressed} />
            </Pressable>
          )}
          <View style={styles.space} />
          {answering ? (
            <SquareButton label="Parar a resposta" onPress={onStop}>
              <View style={styles.stop} />
            </SquareButton>
          ) : (
            <SquareButton
              label="Enviar"
              disabled={!ready}
              onPress={() => {
                // A resposta precisa da tela toda.
                Keyboard.dismiss();
                onSend(draft);
              }}
            >
              <Icon name="arrow-up" size={20} color={colors.inverse} strokeWidth={2} />
            </SquareButton>
          )}
        </View>
      </View>
      {offline && canSend(draft) && (
        <Text variant="small" tone="muted" align="center" style={styles.offline}>
          Sem conexão. Sua mensagem fica aqui até a internet voltar.
        </Text>
      )}
      <SkillsSheet
        open={choosingSkill}
        deep={deep}
        onChoose={onApplySkill}
        onDeep={() => change({ deep: !deep })}
        onClose={() => setChoosingSkill(false)}
      />
    </View>
  );
}

/** Enviar e parar, no mesmo lugar da caixa. */
function SquareButton({
  label,
  disabled,
  onPress,
  children,
}: {
  label: string;
  disabled?: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [styles.square, pressed && styles.squarePressed, disabled && styles.disabled]}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sheet,
    borderCurve: 'continuous',
    backgroundColor: colors.background,
  },
  focused: { borderColor: colors.primary },
  blocked: { backgroundColor: colors.field },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm - 2,
    paddingHorizontal: space.md,
    paddingTop: space.md,
  },
  input: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.xs,
    fontFamily: fonts.regular,
    fontSize: typography.input.fontSize,
    lineHeight: typography.input.lineHeight,
    color: colors.text,
  },
  tools: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingLeft: space.xs + 2,
    paddingRight: space.sm,
    paddingBottom: space.sm - 2,
  },
  deep: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm - 2,
    flexShrink: 1,
    minHeight: 28,
    paddingHorizontal: space.sm + 2,
    borderWidth: 1,
    borderColor: colors.primary200,
    borderRadius: radius.pill,
    backgroundColor: colors.primarySoft,
  },
  deepText: { flexShrink: 1, color: colors.primaryPressed },
  space: { flex: 1 },
  square: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.control,
    backgroundColor: colors.primary,
  },
  squarePressed: { backgroundColor: colors.primaryPressed },
  disabled: { opacity: 0.4 },
  stop: { width: 12, height: 12, borderRadius: 2, backgroundColor: colors.inverse },
  offline: { paddingTop: space.sm },
});
