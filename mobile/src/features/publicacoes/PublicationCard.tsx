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
import { Menu, type MenuAction, type MenuIcon } from '@/components/Menu';
import { Block } from '@/components/Surface';
import { Text } from '@/components/Text';
import { date, plural } from '@/lib/format';
import { blockLift, colors, radius, size, space } from '@/theme';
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
const TREATMENTS: Record<PublicationStatus, { action: Treatment; label: string; icon: MenuIcon }[]> = {
  RECEIVED: [
    { action: 'complete', label: 'Concluir', icon: 'check' },
    { action: 'discard', label: 'Dispensar', icon: 'archive' },
  ],
  REJECTED: [{ action: 'restore', label: 'Restaurar', icon: 'undo' }],
  ASSIGNED: [],
};

/** Publicação na lista, num bloco: os dados, o começo do texto e o tratamento, por botão, gesto ou toque longo. */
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
  const [pressed, setPressed] = useState(false);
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
    ...treatments.map(({ action, label, icon }) => ({ label, icon, onPress: () => void treat(action) })),
    ...(onSelect ? [{ label: 'Selecionar', icon: 'check-square' as const, onPress: onSelect }] : []),
    {
      label: 'Não é do escritório',
      icon: 'trash-alt',
      destructive: true,
      onPress: () => void treat('exclude'),
    },
  ];

  const press = selection ? selection.toggle : onOpen;
  /** A área que abre (ou marca) a publicação: o cartão inteiro, menos os botões, e escurece junto. */
  const touch = {
    accessible: false,
    disabled: selection?.disabled,
    onPress: press,
    onPressIn: () => setPressed(true),
    onPressOut: () => setPressed(false),
  };
  const card = (
    <Menu menu={{ actions: treatable ? actions : [] }} trigger="hold">
      <Block style={selection?.checked && styles.checked}>
        {/* Um véu, e não outro fundo: o cartão continua opaco sobre o painel do arrasto. */}
        {pressed && <View style={[StyleSheet.absoluteFill, styles.pressed]} />}
        <Pressable {...touch} style={styles.content}>
          {selection && (
            // Só o desenho: para o VoiceOver, a caixa de marcar é o cartão inteiro.
            <View aria-hidden pointerEvents="none">
              <Checkbox
                checked={selection.checked}
                disabled={selection.disabled}
                onChange={selection.toggle}
              />
            </View>
          )}
          <CardSummary
            publication={p}
            analysis={analysis}
            selection={selection}
            onPress={press}
            actions={treatable ? actions : []}
          />
        </Pressable>
        {treatable && (
          // Fora da área acima: o toque no "…", que abre o menu do sistema, não pode abrir também a publicação.
          <View style={styles.buttons}>
            {onSuggested && (
              <Button
                title="Atividade sugerida"
                icon="assistant"
                variant="neutral"
                size="sm"
                onPress={onSuggested}
                style={styles.suggested}
              />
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
              small
              disabled={!!busy}
              // As demais ações já estão ao lado, em botões.
              menu={{ actions: actions.slice(treatments.length) }}
            />
            <Pressable {...touch} style={styles.rest} />
          </View>
        )}
      </Block>
    </Menu>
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
        {!selection && <Icon name="angle-right" size="small" color={colors.subtle} style={styles.arrow} />}
      </View>
      {!!process && <Text numberOfLines={2}>{process}</Text>}
      <Text tone="muted" numberOfLines={2}>
        {preview}
      </Text>
      {analyzed && (
        <Block style={styles.analysis}>
          <Icon name="assistant" color={colors.muted} />
          <Text numberOfLines={2} style={styles.analysisText}>
            {!!act && <Text variant="medium">{act}</Text>}
            {!!analysis.deadline && (
              <>
                {`${act ? ' · ' : ''}prazo sugerido até `}
                <Text variant="strong" tone="primary">
                  {date(analysis.deadline.dueDate)}
                </Text>
              </>
            )}
            {!!analysis.summary && (
              <Text tone="muted">{`${act || analysis.deadline ? ' — ' : ''}${analysis.summary}`}</Text>
            )}
          </Text>
        </Block>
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
      <Icon name={icon} color={color} />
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
  content: { flexDirection: 'row', gap: space.md, padding: space.lg },
  checked: { backgroundColor: colors.primarySoft },
  pressed: { backgroundColor: colors.neutralPressed },
  summary: { flex: 1, minWidth: 0, gap: space.xs + 2 },
  top: { flexDirection: 'row', gap: space.md },
  data: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.sm },
  arrow: { marginTop: 2 },
  analysis: {
    flexDirection: 'row',
    gap: space.sm,
    marginTop: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.sm + 2,
    borderRadius: radius.control,
  },
  analysisText: { flex: 1 },
  buttons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.sm,
    marginTop: -space.xs,
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
  },
  rest: { flexGrow: 1, height: size.small },
  suggested: { width: '100%' },
  // A sombra é daqui: o arrasto corta a do bloco de dentro.
  swipe: { ...blockLift, borderRadius: radius.card, borderCurve: 'continuous' },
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
