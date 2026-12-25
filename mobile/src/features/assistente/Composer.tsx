import { useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { SOURCES, type Source } from '@/components/Attachments';
import type { TextInputRef } from '@/components/Field';
import { Icon } from '@/components/Icon';
import type { MenuContent } from '@/components/Menu';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { RoundAction, WritingBox } from '@/components/WritingBox';
import { pickDocuments, pickPhotos, takePhoto, type PickedFile } from '@/lib/files';
import { colors, space } from '@/theme';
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
 * Caixa de mensagem: o "+", o texto e o enviar. O "+" reúne os anexos, os registros, as habilidades e a análise profunda, e o que
 * for escolhido aparece como selo. Para quem conhece os atalhos, "@" e "/" abrem a lista logo acima dela.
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

  const more: MenuContent = {
    actions: [
      ...SOURCES.map(({ source, ...look }) => ({
        ...look,
        disabled: files.length >= MAX_FILES,
        onPress: () => void attach(source),
      })),
      {
        icon: 'folder',
        label: 'Processo ou cliente',
        hidden: !mentionTypes.length,
        disabled: full,
        onPress: () => onCite(null),
      },
      {
        icon: 'briefcase',
        label: 'Habilidades',
        divided: true,
        onPress: () => {
          Keyboard.dismiss();
          setChoosingSkill(true);
        },
      },
      { icon: 'layer-group', label: DEEP.label, selected: deep, onPress: () => change({ deep: !deep }) },
    ],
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
      <WritingBox
        inputRef={inputRef}
        testID="caixa"
        accessibilityLabel="Mensagem para o Assistente"
        placeholder={blocked ? 'Indisponível agora' : (skill?.placeholder ?? 'Pergunte ao Assistente')}
        maxLength={MAX_LENGTH}
        editable={!blocked}
        value={content}
        onChangeText={write}
        onSelectionChange={({ nativeEvent: { selection } }) => setCaret(selection.end)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onLayout={({ nativeEvent }) => setBoxHeight(nativeEvent.layout.height)}
        above={
          (files.length > 0 || !!skill || mentions.length > 0) && (
            <>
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
                      label={skill.label}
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
            </>
          )
        }
        start={
          <RoundAction label="Adicionar à mensagem" menu={more} disabled={blocked} loading={attaching}>
            <Icon name="plus" size="button" />
          </RoundAction>
        }
        middle={
          deep && (
            <RecordChip
              highlighted
              icon="layer-group"
              label={DEEP.label}
              removeLabel="Desligar a análise profunda"
              onRemove={() => change({ deep: false })}
            />
          )
        }
        end={
          answering ? (
            <RoundAction label="Parar a resposta" strong onPress={onStop}>
              <View style={styles.stop} />
            </RoundAction>
          ) : (
            <RoundAction
              label="Enviar"
              strong={ready}
              disabled={!ready}
              onPress={() => {
                // A resposta precisa da tela toda.
                Keyboard.dismiss();
                onSend(draft);
              }}
            >
              <Icon name="arrow-up" size="button" color={ready ? colors.onStrong : colors.subtle} />
            </RoundAction>
          )
        }
      />
      {offline && canSend(draft) && (
        <Text variant="small" tone="muted" align="center" style={styles.offline}>
          Sem conexão. Sua mensagem fica aqui até a internet voltar.
        </Text>
      )}
      <SkillsSheet open={choosingSkill} onChoose={onApplySkill} onClose={() => setChoosingSkill(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm - 2,
    paddingHorizontal: space.md,
    paddingTop: space.md,
  },
  stop: { width: 12, height: 12, borderRadius: 2, backgroundColor: colors.onStrong },
  offline: { paddingTop: space.sm },
});
