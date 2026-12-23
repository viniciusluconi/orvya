import { PUBLICATION_STATUS_LABEL } from '@orvya/shared';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import ReanimatedSwipeable, {
  SwipeDirection,
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { Badge } from '@/components/Badge';
import { Button, IconButton } from '@/components/Button';
import { Checkbox } from '@/components/Field';
import { Icon, type IconName } from '@/components/Icon';
import { AssistantSymbol } from '@/components/Logo';
import { Text } from '@/components/Text';
import { showMenu, type MenuAction } from '@/lib/dialogs';
import { date, plural } from '@/lib/format';
import { colors, fonts, radius, space } from '@/theme';
import { communicationLabel, matterTitle, processNumber, publicationDate, treatedLabel } from './rules';
import { publicationPreview } from './text';
import type { ListAnalysis, Publication, PublicationStatus } from './types';
import type { Treatment } from './useTreatment';

export interface PublicationCardProps {
  publication: Publication;
  /** Leitura do Assistente, quando houver. */
  analysis?: ListAnalysis;
  /** Em modo de seleção o cartão só marca e desmarca. */
  selection?: { checked: boolean; disabled: boolean; toggle: () => void };
  onOpen: () => void;
  /** Trata a publicação; `false` quando a pessoa desistiu ou não deu certo. Sem ele, só leitura. */
  onTreat?: (action: Treatment) => Promise<boolean>;
  /** Entra no modo de seleção com esta publicação marcada. */
  onSelect?: () => void;
  /** Abre o formulário com o prazo sugerido pelo Assistente. */
  onSuggested?: () => void;
}

/** Tratamento de cada situação. Concluída é o fim: não aceita mais nada. */
const TREATMENTS: Record<PublicationStatus, { action: Treatment; label: string }[]> = {
  RECEIVED: [
    { action: 'complete', label: 'Concluir' },
    { action: 'discard', label: 'Dispensar' },
  ],
  REJECTED: [{ action: 'restore', label: 'Restaurar' }],
  ASSIGNED: [],
};

/** Publicação na lista: os dados, o começo do texto e o tratamento, por botão, gesto ou toque longo. */
export function PublicationCard({
  publication: p,
  analysis,
  selection,
  onOpen,
  onTreat,
  onSelect,
  onSuggested,
}: PublicationCardProps) {
  const [busy, setBusy] = useState<Treatment | null>(null);
  const treat = async (action: Treatment) => {
    if (!onTreat || busy) return false;
    setBusy(action);
    try {
      return await onTreat(action);
    } finally {
      setBusy(null);
    }
  };
  const treatable = !!onTreat && p.status !== 'ASSIGNED' && !selection;
  const treatments = TREATMENTS[p.status];
  const actions: MenuAction[] = [
    ...treatments.map(({ action, label }) => ({ label, onPress: () => void treat(action) })),
    ...(onSelect ? [{ label: 'Selecionar', onPress: onSelect }] : []),
    { label: 'Não é do escritório', destructive: true, onPress: () => void treat('exclude') },
  ];
  const openMenu = (menu: MenuAction[]) => showMenu(menu, { title: `Publicação de ${publicationDate(p)}` });

  const card = (
    <Pressable
      accessible={false}
      disabled={selection?.disabled}
      onPress={selection ? selection.toggle : onOpen}
      onLongPress={treatable ? () => openMenu(actions) : undefined}
      style={({ pressed }) => [
        styles.card,
        selection?.checked && styles.checked,
        pressed && { backgroundColor: colors.neutral },
      ]}
    >
      {selection && (
        // Só o desenho: para o VoiceOver, a caixa de marcar é o cartão inteiro.
        <View aria-hidden pointerEvents="none">
          <Checkbox checked={selection.checked} disabled={selection.disabled} onChange={selection.toggle} />
        </View>
      )}
      <View style={styles.main}>
        <CardSummary
          publication={p}
          analysis={analysis}
          selection={selection}
          onPress={selection ? selection.toggle : onOpen}
          actions={treatable ? actions : []}
        />
        {treatable && (
          <View style={styles.buttons}>
            {onSuggested && (
              <Pressable
                accessibilityRole="button"
                hitSlop={{ top: 4, bottom: 4 }}
                onPress={onSuggested}
                style={({ pressed }) => [styles.suggested, pressed && { backgroundColor: colors.primary100 }]}
              >
                <AssistantSymbol size={14} color={colors.primaryPressed} />
                <Text variant="medium" style={{ color: colors.primaryPressed }}>
                  Atividade sugerida
                </Text>
              </Pressable>
            )}
            {treatments.map(({ action, label }) => (
              <Button
                key={action}
                title={label}
                size="sm"
                variant={action === 'complete' ? 'primary' : 'neutral'}
                loading={busy === action}
                disabled={!!busy && busy !== action}
                onPress={() => void treat(action)}
              />
            ))}
            <IconButton
              icon="ellipsis-h"
              label="Mais ações da publicação"
              variant="neutral"
              size={32}
              iconSize={16}
              disabled={!!busy}
              // As demais ações já estão ao lado, em botões.
              onPress={() => openMenu(actions.slice(treatments.length))}
            />
          </View>
        )}
      </View>
    </Pressable>
  );

  return treatable ? (
    <SwipeToTreat received={p.status === 'RECEIVED'} onTreat={treat}>
      {card}
    </SwipeToTreat>
  ) : (
    card
  );
}

/** Tudo o que se lê no cartão. Para o VoiceOver é uma frase só, com o tratamento nas ações. */
function CardSummary({
  publication: p,
  analysis,
  selection,
  onPress,
  actions,
}: Pick<PublicationCardProps, 'publication' | 'analysis' | 'selection'> & {
  onPress: () => void;
  actions: MenuAction[];
}) {
  const number = processNumber(p);
  const process = number && (p.matter ? matterTitle(p.matter, number) : number);
  const preview = publicationPreview(p.content) || 'Conteúdo da publicação não informado.';
  const act = analysis?.actDescription || analysis?.actLabel;
  const analyzed = !!analysis && !!(act || analysis.summary);
  const kind = communicationLabel(p);
  const status = p.status === 'RECEIVED' ? null : PUBLICATION_STATUS_LABEL[p.status];
  const note = p.matter
    ? p.activitiesCount > 0 && plural(p.activitiesCount, 'atividade criada', 'atividades criadas')
    : p.status === 'RECEIVED' &&
      !!p.cnjNumber &&
      !p.matterSuggestion &&
      'Nenhum processo cadastrado com este número.';
  const treated = treatedLabel(p);
  const deadline = analysis?.deadline && `prazo sugerido até ${date(analysis.deadline.dueDate)}`;
  return (
    <View
      accessible
      accessibilityRole={selection ? 'checkbox' : 'button'}
      accessibilityState={selection && { checked: selection.checked, disabled: selection.disabled }}
      accessibilityHint={selection ? undefined : 'Abre a publicação'}
      accessibilityLabel={[
        `Publicação de ${publicationDate(p)}`,
        p.journal,
        kind,
        process && `processo ${process}`,
        status,
        preview.slice(0, 160),
        analyzed && ['Assistente:', act, deadline].filter(Boolean).join(' '),
        note,
        treated,
      ]
        .filter(Boolean)
        .join(', ')}
      accessibilityActions={actions.map(({ label }) => ({ name: label, label }))}
      onAccessibilityAction={({ nativeEvent }) =>
        actions.find(({ label }) => label === nativeEvent.actionName)?.onPress()
      }
      onAccessibilityTap={onPress}
      style={styles.summary}
    >
      <View style={styles.top}>
        <View style={styles.data}>
          <Text>{publicationDate(p)}</Text>
          {!!p.journal && <Text tone="muted">{p.journal}</Text>}
          {!!kind && <Text tone="muted">{kind}</Text>}
          {status && <Badge tone={p.status === 'ASSIGNED' ? 'success' : 'neutral'}>{status}</Badge>}
        </View>
        {!selection && <Icon name="arrow-right" size={16} color={colors.muted} style={styles.arrow} />}
      </View>
      {!!process && <Text numberOfLines={2}>{process}</Text>}
      <Text tone="muted" numberOfLines={2} style={styles.preview}>
        {preview}
      </Text>
      {analyzed && (
        <View style={styles.analysis}>
          <AssistantSymbol size={16} color={colors.primary} />
          <Text numberOfLines={2} style={styles.analysisText}>
            {!!act && <Text variant="medium">{act}</Text>}
            {!!analysis.deadline && (
              <>
                {`${act ? ' · ' : ''}prazo sugerido até `}
                <Text style={styles.deadline}>{date(analysis.deadline.dueDate)}</Text>
              </>
            )}
            {!!analysis.summary && (
              <Text tone="muted">{`${act || analysis.deadline ? ' — ' : ''}${analysis.summary}`}</Text>
            )}
          </Text>
        </View>
      )}
      {!!note && (
        <Text variant="small" tone="muted">
          {note}
        </Text>
      )}
      {!!treated && (
        <Text variant="small" tone="muted">
          {treated}
        </Text>
      )}
    </View>
  );
}

/** O que aparece atrás do cartão enquanto ele é arrastado para um dos lados. */
function SwipePanel({
  title,
  icon,
  right,
  progress,
}: {
  title: string;
  icon: IconName;
  right?: boolean;
  /** Acima de zero só no sentido deste lado. */
  progress: SharedValue<number>;
}) {
  const color = right ? colors.text : colors.inverse;
  // Os dois lados ocupam o cartão inteiro: sem isto, um cobriria o outro, e a cor vazaria nos cantos do cartão parado.
  const visibility = useAnimatedStyle(() => ({ opacity: progress.get() > 0 ? 1 : 0 }));
  return (
    <Animated.View aria-hidden style={[styles.panel, right && styles.panelRight, visibility]}>
      <Icon name={icon} size={20} color={color} />
      <Text variant="strong" style={{ color }}>
        {title}
      </Text>
    </Animated.View>
  );
}

/** Distância do arrasto a partir da qual soltar o dedo já trata a publicação. */
const SWIPE = 96;

/** Arrastar para a direita conclui (ou restaura); para a esquerda, dispensa. O cartão volta se nada mudou. */
function SwipeToTreat({
  received,
  onTreat,
  children,
}: {
  received: boolean;
  onTreat: (action: Treatment) => Promise<boolean>;
  children: React.ReactNode;
}) {
  const swipeable = useRef<SwipeableMethods>(null);
  return (
    <ReanimatedSwipeable
      ref={swipeable}
      leftThreshold={SWIPE}
      rightThreshold={SWIPE}
      overshootLeft={false}
      overshootRight={false}
      containerStyle={styles.swipe}
      renderLeftActions={(progress) =>
        received ? (
          <SwipePanel title="Concluir" icon="check" progress={progress} />
        ) : (
          <SwipePanel title="Restaurar" icon="undo" progress={progress} />
        )
      }
      renderRightActions={
        received
          ? (progress) => <SwipePanel title="Dispensar" icon="archive" right progress={progress} />
          : undefined
      }
      onSwipeableWillOpen={(direction) => {
        const action = direction === SwipeDirection.LEFT ? 'discard' : received ? 'complete' : 'restore';
        void onTreat(action).then((done) => {
          if (!done) swipeable.current?.close();
        });
      }}
    >
      {children}
    </ReanimatedSwipeable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    backgroundColor: colors.background,
  },
  checked: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  main: { flex: 1, minWidth: 0, gap: space.sm + 2 },
  summary: { gap: space.xs + 2 },
  top: { flexDirection: 'row', gap: space.md },
  data: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.sm },
  arrow: { marginTop: 2 },
  preview: { lineHeight: 21 },
  analysis: {
    flexDirection: 'row',
    gap: space.sm - 2,
    paddingHorizontal: 10,
    paddingVertical: space.sm - 2,
    borderWidth: 1,
    borderColor: colors.primary200,
    borderRadius: radius.control,
    backgroundColor: colors.primarySoft,
  },
  analysisText: { flex: 1, lineHeight: 21 },
  deadline: { fontFamily: fonts.semibold, color: colors.primary },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  suggested: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm - 2,
    width: '100%',
    minHeight: 36,
    borderWidth: 1,
    borderColor: colors.primary200,
    borderRadius: radius.pill,
    backgroundColor: colors.primarySoft,
  },
  swipe: { borderRadius: radius.card, borderCurve: 'continuous' },
  panel: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.xl,
    borderRadius: radius.card,
    backgroundColor: colors.primary,
  },
  panelRight: { justifyContent: 'flex-end', backgroundColor: colors.neutral },
});
