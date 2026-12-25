import { ACTIVITY_STATUS_LABEL, ACTIVITY_TYPE_LABEL } from '@orvya/shared';
import * as Clipboard from 'expo-clipboard';
import { use, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Badge } from '@/components/Badge';
import { IconButton } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Menu, type MenuAction } from '@/components/Menu';
import { RichTextView } from '@/components/RichText';
import { LastRow } from '@/components/Row';
import { RowLine, useBackdrop } from '@/components/Surface';
import { SwipeRow } from '@/components/SwipeRow';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { HearingSuggestions } from '@/features/notificacoes/HearingSuggestions';
import { usePerms } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { colors, size, space } from '@/theme';
import { CourtDocuments, type CourtDocumentList } from './CourtDocuments';
import { openActivity } from './links';
import { movementAuthor, movementKind, movementWhen, parseMovement } from './movements';
import type { LinkedActivity, Movement } from './types';

/** Linhas do complemento antes de "Ler mais": sentenças e despachos chegam inteiros. */
const LINES = 4;
/** Sem corte, mas com o mesmo desenho do texto cortado, para as duas alturas poderem ser comparadas. */
const UNCUT = 10_000;

/** Atividades que podem nascer de um andamento, com o ícone de cada uma. */
const KINDS = ['DEADLINE', 'HEARING', 'TASK'] as const;
const KIND_ICON = { DEADLINE: 'stopwatch', HEARING: 'gavel', TASK: 'clipboard-list' } as const;
export type MovementActivity = (typeof KINDS)[number];

/** Andamento na lista do processo: data, nome do movimento, complemento, quem movimentou, documentos e audiências. */
export function MovementRow({
  movement,
  matterTitle,
  instance,
  term = '',
  highlighted,
  documents,
  onCreate,
  onEdit,
  onDelete,
}: {
  movement: Movement;
  matterTitle: string;
  /** "Recurso · 2º Grau", quando não é do processo principal. */
  instance?: string;
  /** Pesquisa em vigor: destaca o texto e o mostra inteiro. */
  term?: string;
  highlighted?: boolean;
  documents: CourtDocumentList;
  onCreate: (type: MovementActivity) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const perms = usePerms();
  const toast = useToast();
  const last = use(LastRow);
  const backgroundColor = useBackdrop();
  const [open, setOpen] = useState(false);
  const [heights, setHeights] = useState({ visible: 0, whole: 0 });
  const parsed = parseMovement(movement.contentHtml);
  const manual = movement.source === 'MANUAL';
  const author = movementAuthor(movement, parsed);
  const kind = manual ? null : movementKind(parsed.title);
  const when = [
    movement.eventNumber !== null && `Evento ${movement.eventNumber}`,
    movementWhen(movement.occurredAt),
  ]
    .filter(Boolean)
    .join(' · ');
  const text = [parsed.title, parsed.body].filter(Boolean).join('\n');
  // O que pode ser cortado: texto curto, de uma linha só, cabe sempre e dispensa a medida.
  const content = manual ? text : parsed.body;
  const long = !term && (content.length > 120 || content.includes('\n'));
  const cut = long && !open && heights.visible > 0 && heights.whole > heights.visible + 1;
  const expandable = cut || (long && open);
  const measure = (part: keyof typeof heights) => (height: number) =>
    setHeights((current) => (current[part] === height ? current : { ...current, [part]: height }));
  const clamp = (render: (lines?: number) => ReactNode) =>
    long && !open ? <Clamped onMeasure={measure}>{render}</Clamped> : render();

  const creatable = perms.readOnly ? [] : KINDS.filter((type) => perms.canCreateActivity(type));
  const actions: MenuAction[] = [
    ...creatable.map((type) => ({
      label: `Criar ${ACTIVITY_TYPE_LABEL[type].toLowerCase()}`,
      icon: KIND_ICON[type],
      onPress: () => onCreate(type),
    })),
    {
      label: 'Copiar texto',
      icon: 'copy',
      onPress: () => {
        void Clipboard.setStringAsync(text);
        toast.success('Texto copiado.');
      },
    },
    {
      label: 'Editar andamento',
      icon: 'edit',
      onPress: onEdit,
      hidden: perms.readOnly || !movement.permissions.canEdit,
    },
    {
      label: 'Excluir andamento',
      icon: 'trash-alt',
      destructive: true,
      onPress: onDelete,
      hidden: perms.readOnly || !movement.permissions.canDelete,
    },
  ];

  return (
    <SwipeRow
      trailing={
        creatable.includes('DEADLINE')
          ? [
              {
                label: 'Criar prazo',
                icon: 'calendar-plus',
                color: colors.danger,
                onPress: () => onCreate('DEADLINE'),
              },
            ]
          : []
      }
    >
      <View
        style={[styles.row, { backgroundColor }, highlighted && styles.highlighted]}
        testID={`andamento-${movement.id}`}
      >
        <View style={styles.main}>
          <Menu menu={{ actions }} trigger="hold" style={styles.text}>
            <Pressable
              accessible
              accessibilityRole={expandable ? 'button' : undefined}
              accessibilityState={expandable ? { expanded: open } : undefined}
              accessibilityLabel={[
                when,
                kind?.label,
                text,
                manual && 'Registro manual',
                movement.shareWithClient && 'Compartilhado com o cliente',
                instance,
                author && `Movimentado por ${author}`,
              ]
                .filter(Boolean)
                .join(', ')}
              onPress={expandable ? () => setOpen(!open) : undefined}
              style={styles.texts}
            >
              <Text variant="small" tone="muted">
                {when}
              </Text>
              {manual && !term ? (
                clamp((lines) => <RichTextView html={movement.contentHtml} numberOfLines={lines} />)
              ) : (
                <>
                  {!!parsed.title && (
                    <View style={styles.title}>
                      <Marked text={parsed.title} term={term} />
                      {kind && <Badge tone={kind.tone}>{kind.label}</Badge>}
                    </View>
                  )}
                  {!!parsed.body &&
                    clamp((lines) => (
                      <Marked text={parsed.body} term={term} muted={!!parsed.title} lines={lines} />
                    ))}
                </>
              )}
              {expandable && <Text tone="primary">{open ? 'Ler menos' : 'Ler mais'}</Text>}
              {(manual || movement.shareWithClient || instance || author) && (
                <View style={styles.meta}>
                  {manual && <Badge>Registro manual</Badge>}
                  {movement.shareWithClient && <Badge tone="info">Compartilhado com o cliente</Badge>}
                  {!!instance && (
                    <Text variant="small" tone="muted">
                      {instance}
                    </Text>
                  )}
                  {!!author && (
                    <Text variant="small" tone="muted">
                      {`Movimentado por: ${author}`}
                    </Text>
                  )}
                </View>
              )}
            </Pressable>
          </Menu>
          <IconButton
            icon="ellipsis-h"
            label={`Mais ações do andamento de ${when}`}
            small
            menu={{ actions }}
            style={styles.more}
          />
        </View>
        <CourtDocuments movement={movement} list={documents} />
        {movement.linkedActivities?.map((activity) => (
          <LinkedHearing key={activity.id} activity={activity} />
        ))}
        <HearingSuggestions matterId={movement.matterId} matterTitle={matterTitle} movementId={movement.id} />
        {!last && <RowLine />}
      </View>
    </SwipeRow>
  );
}

/** Texto nas primeiras linhas, com uma cópia invisível sem corte: a diferença das alturas diz se sobrou algo. */
function Clamped({
  onMeasure,
  children,
}: {
  onMeasure: (part: 'visible' | 'whole') => (height: number) => void;
  children: (lines: number) => ReactNode;
}) {
  const report = (part: 'visible' | 'whole') => (event: LayoutChangeEvent) =>
    onMeasure(part)(event.nativeEvent.layout.height);
  return (
    <View>
      <View onLayout={report('visible')}>{children(LINES)}</View>
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.ghost}
        onLayout={report('whole')}
      >
        {children(UNCUT)}
      </View>
    </View>
  );
}

/** Texto com todas as ocorrências da pesquisa destacadas. */
function Marked({
  text,
  term,
  muted,
  lines,
}: {
  text: string;
  term: string;
  muted?: boolean;
  lines?: number;
}) {
  const wanted = term.toLocaleLowerCase('pt-BR');
  const parts: ReactNode[] = [];
  let from = 0;
  if (wanted) {
    const lower = text.toLocaleLowerCase('pt-BR');
    for (let at = lower.indexOf(wanted); at >= 0; at = lower.indexOf(wanted, from)) {
      const end = at + wanted.length;
      parts.push(
        text.slice(from, at),
        <Text key={at} style={styles.mark}>
          {text.slice(at, end)}
        </Text>,
      );
      from = end;
    }
  }
  return (
    <Text tone={muted ? 'muted' : 'default'} numberOfLines={lines} style={styles.shrink}>
      {parts}
      {text.slice(from)}
    </Text>
  );
}

/** Audiência criada a partir do andamento; abre a atividade. */
function LinkedHearing({ activity }: { activity: LinkedActivity }) {
  const label = [
    activity.title,
    activity.startAt && dateTime(activity.startAt),
    activity.status !== 'OPEN' && ACTIVITY_STATUS_LABEL[activity.status],
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => openActivity(activity.id)}
      style={({ pressed }) => [styles.linked, pressed && styles.pressed]}
    >
      <Icon name="calendar-check" color={colors.muted} />
      <Text tone="primary" style={styles.shrink}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    gap: space.xs,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  highlighted: { backgroundColor: colors.primarySoft },
  main: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  text: { flex: 1, minWidth: 0 },
  texts: { gap: space.xs },
  title: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.sm,
    rowGap: space.xs,
  },
  meta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.sm,
    rowGap: space.xs,
  },
  more: { marginTop: -space.xs },
  ghost: { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 },
  mark: { backgroundColor: colors.primary100 },
  shrink: { flexShrink: 1 },
  linked: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: size.touch - space.sm },
  pressed: { opacity: 0.6 },
});
