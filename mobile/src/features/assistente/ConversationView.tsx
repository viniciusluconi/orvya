import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { router, useIsFocused, useNavigation, type Href } from 'expo-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { KeyboardStickyView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { TextInputRef } from '@/components/Field';
import { Skeleton } from '@/components/Loading';
import { Banner, EmptyState, ErrorState } from '@/components/States';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { usePerms } from '@/lib/auth';
import { showMenu } from '@/lib/dialogs';
import { colors, size, space } from '@/theme';
import { useChatConfig } from './api';
import { useChatActions } from './chatActions';
import { Composer } from './Composer';
import { ConversationBar } from './ConversationBar';
import { creditsLeft, creditsRunningOut } from './credits';
import { mainFile, useDocumentFiles } from './documents';
import { addMention, EMPTY, isBlank } from './draft';
import { DraftSheet } from './DraftSheet';
import { MentionSheet } from './MentionSheet';
import { documentsOf, type ReadyDocument } from './message';
import type { Subject } from './open';
import { isKnownType } from './RecordChip';
import { RenameSheet } from './RenameSheet';
import { Start } from './Start';
import { useAssistant } from './status';
import { isInstant, suggestionsFor, type Suggestion } from './suggestions';
import { useTaskResult } from './tasks';
import { Thread } from './Thread';
import type { Chat, DraftProposal, Mention, MentionType, Skill } from './types';
import { useConversation } from './useConversation';
import { useDockSpace, useKeyboardGap } from './useKeyboardGap';

/** Os avisos já deixam livre uma barra comum no fim da tela, menor que a caixa de mensagem. */
const TOAST_GAP = 56;

/** O aviso de saldo baixo aparece uma vez por sessão. */
const LOW_SEEN = ['captain', 'low-credits-seen'];

const useOnline = () =>
  useSyncExternalStore(
    (listener) => onlineManager.subscribe(listener),
    () => onlineManager.isOnline(),
  );

const mentionOf = (subject: Subject | null): Mention | null =>
  subject && subject.type !== 'consultation'
    ? { type: subject.type, id: subject.id, label: subject.label }
    : null;

/** Uma conversa, nova ou guardada: as mensagens ou a saudação e, embaixo, a caixa. */
export function ConversationView({
  id,
  subject,
  tab,
  onNew,
}: {
  id: string | null;
  /** Registro de que a pessoa partiu: já vai citado. */
  subject: Subject | null;
  /** Na aba do Assistente, com a barra de abas embaixo. */
  tab?: boolean;
  /** Começa outra conversa nesta mesma tela. */
  onNew: () => void;
}) {
  const insets = useSafeAreaInsets();
  const dockSpace = useDockSpace();
  const keyboardGap = useKeyboardGap();
  const navigation = useNavigation();
  const client = useQueryClient();
  const perms = usePerms();
  const online = useOnline();
  const assistant = useAssistant();
  const config = useChatConfig(true);
  const actions = useChatActions();
  const cited = mentionOf(subject);
  const chat = useConversation(id, subject, cited && addMention(EMPTY, cited));
  const files = useDocumentFiles(chat.id);
  const input = useRef<TextInputRef>(null);
  const [citing, setCiting] = useState<{ open: boolean; type: MentionType | null }>({
    open: false,
    type: null,
  });
  const [renaming, setRenaming] = useState<Chat | null>(null);
  const [reading, setReading] = useState<DraftProposal | null>(null);
  const lowSeen = useTaskResult<boolean>(LOW_SEEN);

  const { draft, setDraft, messages, answering, deleted } = chat;
  const skills = config.data?.skills ?? [];
  const mentionTypes = (config.data?.mentionTypes ?? []).filter(isKnownType);
  const usable = assistant.usable('copilot');
  const blocked = usable ? null : (assistant.reason ?? 'O Assistente não está disponível agora.');
  const isNew = !chat.id && !messages.length;
  const free = usable && online && !answering;
  /** Com o pedido já começado na caixa, as sugestões só atrapalham. */
  const started = !!draft.content.trim() || !!draft.skill || draft.files.length > 0;

  useEffect(() => {
    if (deleted) onNew();
  }, [deleted, onNew]);

  const cite = (type: MentionType | null) => {
    Keyboard.dismiss();
    setCiting({ open: true, type });
  };
  /** A habilidade pede um tipo de registro que ainda não foi citado: abre a escolha dele. */
  const citeFor = ({ mention: type }: Skill) => {
    if (type && mentionTypes.includes(type) && !draft.mentions.some((other) => other.type === type))
      cite(type);
  };
  const applySkill = (skill: Skill) => {
    if (free && isInstant(skill) && isBlank(draft)) return chat.send({ ...EMPTY, skill });
    setDraft((current) => ({ ...current, skill }));
    citeFor(skill);
  };
  /** A pergunta pronta vai com os registros que estão na caixa. Sem internet, fica nela. */
  const suggest = ({ question, skill }: Suggestion) => {
    if (question) {
      const asked = { ...draft, content: question, skill: skill ?? null };
      setDraft(asked);
      if (free) chat.send(asked);
    } else if (skill) applySkill(skill);
  };

  const openList = () => {
    const { routes, index } = navigation.getState() ?? { routes: [], index: 0 };
    if (routes[index - 1]?.name === 'assistente/conversas') router.back();
    else router.push(`/assistente/conversas${chat.id ? `?atual=${chat.id}` : ''}` as Href);
  };
  const openDocument = (document: ReadyDocument) => {
    if (document.type === 'DOCUMENT') setReading(document);
    else {
      const file = mainFile(document.files);
      if (file) void files.open(file);
    }
  };
  const documents = documentsOf(messages);
  const openDocuments = () =>
    documents.length === 1
      ? openDocument(documents[0])
      : showMenu(
          documents.map((document) => ({ label: document.title, onPress: () => openDocument(document) })),
          { title: 'Documentos desta conversa' },
        );
  const { chat: current } = chat;
  const more = () =>
    showMenu(
      [
        { label: 'Conversas', onPress: openList },
        {
          label:
            documents.length > 1
              ? `Documentos desta conversa (${documents.length})`
              : 'Documento desta conversa',
          hidden: !documents.length,
          onPress: openDocuments,
        },
        {
          label: current?.pinned ? 'Desafixar' : 'Fixar',
          hidden: !current || perms.readOnly,
          onPress: () => current && actions.togglePin(current),
        },
        {
          label: 'Renomear',
          hidden: !current || perms.readOnly,
          onPress: () => setRenaming(current),
        },
        {
          label: 'Excluir',
          destructive: true,
          hidden: !current || perms.readOnly,
          onPress: () => current && void actions.remove(current),
        },
      ],
      { message: assistant.credits ? creditsLeft(assistant.credits) : undefined },
    );

  const latest = useRef({ openList, more });
  useEffect(() => {
    latest.current = { openList, more };
  });
  const openListNow = useCallback(() => latest.current.openList(), []);
  const moreNow = useCallback(() => latest.current.more(), []);

  const notice =
    answering && !online
      ? 'Sem conexão. A resposta continua e aparece quando a internet voltar.'
      : chat.link === 'lost'
        ? 'Reconectando…'
        : null;

  // Os avisos do app ficam acima da caixa, que ocupa o fim da tela.
  const toast = useToast();
  const focused = useIsFocused();
  const [dock, setDock] = useState(0);
  useEffect(
    () => (focused && dock ? toast.raise(dock - insets.bottom - TOAST_GAP) : undefined),
    [focused, dock, insets.bottom, toast],
  );

  return (
    <View style={styles.screen}>
      <ConversationBar
        title={isNew ? 'Assistente' : (current?.title ?? 'Assistente')}
        isNew={isNew}
        readOnly={perms.readOnly}
        tab={tab}
        onList={openListNow}
        onNew={onNew}
        onMore={moreNow}
      />
      {blocked && (
        <View style={styles.banner}>
          <Banner tone="warning" title="O Assistente não pode responder agora">
            {blocked}
          </Banner>
        </View>
      )}
      {!blocked && assistant.credits?.low && !lowSeen && (
        <View style={styles.banner}>
          <Banner
            tone="warning"
            action={{ label: 'Entendi', onPress: () => client.setQueryData(LOW_SEEN, true) }}
          >
            {creditsRunningOut(assistant.credits)}
          </Banner>
        </View>
      )}
      {chat.missing ? (
        <EmptyState
          illustration="not-found"
          title="Conversa não encontrada"
          description="Ela pode ter sido excluída. As conversas com o Assistente são só de quem as começou."
          action={{ label: 'Começar uma conversa', onPress: onNew }}
        />
      ) : chat.loading ? (
        <ThreadSkeleton />
      ) : chat.error ? (
        <ErrorState
          error={chat.error}
          title="Não foi possível abrir a conversa."
          onRetry={() => void chat.reload()}
        />
      ) : isNew ? (
        <Start
          suggestions={blocked || started || !config.data ? [] : suggestionsFor(subject, skills, perms)}
          note={assistant.credits && !blocked ? creditsLeft(assistant.credits) : null}
          onChoose={suggest}
        />
      ) : (
        <Thread
          messages={messages}
          keyOf={chat.keyOf}
          chatId={chat.id}
          skills={skills}
          resuming={chat.resuming}
          notice={notice}
          offline={!online}
          onDecide={assistant.canDecide ? chat.decide : undefined}
          onRegenerate={free ? chat.regenerate : undefined}
          onAsk={free ? (question) => chat.send({ ...EMPTY, content: question }) : undefined}
        />
      )}
      {!chat.missing && !chat.error && (
        <KeyboardStickyView offset={{ closed: 0, opened: keyboardGap }}>
          <View
            onLayout={({ nativeEvent }) => setDock(nativeEvent.layout.height)}
            style={[styles.dock, { paddingBottom: dockSpace }]}
          >
            <Composer
              draft={draft}
              onChange={setDraft}
              inputRef={input}
              mentionTypes={mentionTypes}
              blocked={!usable}
              offline={!online}
              loading={chat.loading}
              answering={answering}
              onSend={chat.send}
              onStop={chat.stop}
              onCite={cite}
              onApplySkill={applySkill}
              onSkillTyped={citeFor}
            />
            <Text variant="tiny" tone="muted" align="center" style={styles.caution}>
              O Assistente pode cometer erros. Confira prazos e informações importantes.
            </Text>
          </View>
        </KeyboardStickyView>
      )}
      <MentionSheet
        open={citing.open}
        type={citing.type}
        types={mentionTypes}
        chosen={draft.mentions}
        onChoose={(chosen) => setDraft((question) => addMention(question, chosen))}
        onClose={() => setCiting({ ...citing, open: false })}
        onClosed={() => input.current?.focus()}
      />
      <RenameSheet chat={renaming} onClose={() => setRenaming(null)} onSave={actions.rename} />
      <DraftSheet draft={reading} onClose={() => setReading(null)} />
    </View>
  );
}

/** Duas perguntas curtas à direita e as respostas, enquanto a conversa não chega. */
function ThreadSkeleton() {
  return (
    <View
      style={styles.skeleton}
      accessible
      accessibilityLabel="Carregando"
      accessibilityState={{ busy: true }}
    >
      {[0, 1].map((pair) => (
        <View key={pair} style={styles.pair}>
          <Skeleton width="62%" height={48} style={styles.right} />
          <Skeleton width="96%" height={14} />
          <Skeleton width="88%" height={14} />
          <Skeleton width="54%" height={14} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  banner: {
    width: '100%',
    maxWidth: size.content,
    alignSelf: 'center',
    paddingHorizontal: space.lg,
    paddingTop: space.md,
  },
  dock: {
    width: '100%',
    maxWidth: size.content,
    alignSelf: 'center',
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    backgroundColor: colors.background,
  },
  caution: { paddingTop: space.sm },
  skeleton: { flex: 1, gap: 36, padding: space.lg },
  pair: { gap: space.md },
  right: { alignSelf: 'flex-end' },
});
