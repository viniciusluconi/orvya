import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Icon, type IconName } from '@/components/Icon';
import { Text } from '@/components/Text';
import { alpha, colors, radius, space } from '@/theme';
import { changedLines, isCleared } from './changes';
import { cleanNotice, isTechnical } from './cleanText';
import { LabeledRow, labelWidth } from './LabeledRow';
import { openAnswerLink, safeHref } from './links';
import type { Approval, Change } from './types';

/** Ícone pelo que a alteração mexe. */
function iconOf(tool: string): IconName {
  if (tool.startsWith('excluir_')) return 'trash-alt';
  if (tool.endsWith('_processo')) return 'folder';
  if (tool.endsWith('_contato')) return tool.startsWith('criar_') ? 'user-plus' : 'user';
  if (/cobranca|nota_fiscal/.test(tool)) return 'hand-holding-usd';
  return tool.includes('envelope') ? 'file-signature' : 'calendar-check';
}

const ENDINGS = {
  denied: 'Você recusou. Nada foi gravado.',
  skipped: 'Ficou sem confirmação. Nada foi gravado.',
  expired: 'A confirmação expirou. Nada foi gravado.',
};

/** Valor de uma linha: só o novo, com o que mudou em negrito e azul. */
function NewValue({ change: { before, after } }: { change: Change }) {
  if (before === null)
    return (
      <Text variant="small" numberOfLines={3}>
        {cleanNotice(after ?? '—')}
      </Text>
    );
  if (isCleared(after))
    return (
      <Text variant="smallStrong" tone="primary">
        Em branco
      </Text>
    );
  return (
    <View>
      {changedLines(before, cleanNotice(after ?? '')).map((line, index) => (
        <Text key={index} variant="small" tone={line ? 'default' : 'muted'}>
          {line
            ? line.map((piece, n) => (
                <Text
                  key={n}
                  variant={piece.changed ? 'smallStrong' : 'small'}
                  tone={piece.changed ? 'primary' : 'default'}
                >
                  {piece.text}
                </Text>
              ))
            : '…'}
        </Text>
      ))}
    </View>
  );
}

/**
 * Alteração que o Assistente quer fazer: o que muda, o aviso e os botões. Nada é gravado sem o "Pode fazer"; depois da
 * decisão, o cartão mostra como terminou.
 */
export function ApprovalCard({
  tool,
  approval,
  choice,
  sending,
  disabled,
  onChoose,
}: {
  tool: string;
  approval: Approval;
  /** Escolha já feita, enquanto faltam as outras alterações da mesma resposta. */
  choice: boolean | undefined;
  sending: boolean;
  disabled: boolean;
  /** Ausente para quem não pode responder: o cartão só mostra o pedido. */
  onChoose?: (approved: boolean) => void;
}) {
  const { state, danger, item, changes } = approval;
  const title = cleanNotice(approval.title);
  const asking = state === 'requested';
  const width = labelWidth(changes.map((change) => change.label));
  return (
    <View style={[styles.card, asking && danger && styles.dangerous]}>
      <View style={styles.head}>
        <Icon
          name={iconOf(tool)}
          size={16}
          color={danger ? colors.danger : colors.primary}
          style={styles.headIcon}
        />
        <Text accessibilityRole="header" style={styles.fill}>
          <Text tone="muted">{title}</Text>
          {!!item && <Text variant="medium">{` · ${item}`}</Text>}
        </Text>
      </View>
      {changes.map((change, index) => (
        <LabeledRow key={index} label={change.label} width={width}>
          <NewValue change={change} />
        </LabeledRow>
      ))}
      {asking && !!approval.warning && (
        <View style={styles.note}>
          <Icon
            name="exclamation-triangle"
            size={14}
            color={danger ? colors.danger : colors.muted}
            style={styles.noteIcon}
          />
          <Text variant="small" tone={danger ? 'danger' : 'muted'} style={styles.fill}>
            {cleanNotice(approval.warning)}
          </Text>
        </View>
      )}
      {asking && onChoose && choice === undefined && (
        <View style={styles.buttons}>
          <Button
            title="Não fazer"
            variant="neutral"
            disabled={disabled}
            accessibilityLabel={`Não fazer: ${title}`}
            onPress={() => onChoose(false)}
            style={styles.fill}
          />
          <Button
            title={danger ? 'Pode excluir' : 'Pode fazer'}
            variant={danger ? 'danger' : 'primary'}
            disabled={disabled}
            accessibilityLabel={`${danger ? 'Pode excluir' : 'Pode fazer'}: ${title}`}
            onPress={() => onChoose(true)}
            style={styles.fill}
          />
        </View>
      )}
      {asking && onChoose && choice !== undefined && !sending && (
        <View style={styles.waiting}>
          <Text variant="small" tone="muted" style={styles.waitingText}>
            {`${choice ? 'Vai ser feita' : 'Não vai ser feita'} · responda as outras para seguir.`}
          </Text>
          <Button title="Mudar" variant="link" size="sm" onPress={() => onChoose(!choice)} />
        </View>
      )}
      {asking && choice !== undefined && sending && (
        <View style={styles.note}>
          <ActivityIndicator size="small" color={colors.muted} style={styles.spinner} />
          <Text variant="small" tone="muted" style={styles.fill}>
            {choice ? 'Gravando…' : 'Avisando o Assistente…'}
          </Text>
        </View>
      )}
      <Ending approval={approval} />
    </View>
  );
}

/** Como a alteração terminou. */
function Ending({ approval: { state, result, error } }: { approval: Approval }) {
  if (state === 'requested') return null;
  if (state === 'done') {
    const href = safeHref(result?.href);
    return (
      <View style={styles.done}>
        <Icon name="check-circle" size={16} color={colors.success} style={styles.headIcon} />
        <Text variant="medium" tone="success">
          Feito
        </Text>
        {href && (
          <Text
            tone="primary"
            accessibilityRole="link"
            onPress={() => openAnswerLink(href)}
            suppressHighlighting={false}
            style={styles.open}
          >
            {result?.label ? `Abrir ${result.label}` : 'Abrir'}
          </Text>
        )}
      </View>
    );
  }
  if (state === 'failed')
    return (
      <View style={styles.note}>
        <Icon name="exclamation-circle" size={14} color={colors.danger} style={styles.noteIcon} />
        <Text variant="small" tone="danger" style={styles.fill}>
          {!error || isTechnical(error)
            ? 'Não deu certo. Peça de novo ao Assistente.'
            : `Não deu certo: ${cleanNotice(error)}`}
        </Text>
      </View>
    );
  return (
    <View style={styles.note}>
      <Icon name="times-circle" size={14} color={colors.muted} style={styles.noteIcon} />
      <Text variant="small" tone="muted" style={styles.fill}>
        {ENDINGS[state]}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  card: {
    gap: space.sm,
    padding: space.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sheet,
    borderCurve: 'continuous',
    backgroundColor: colors.background,
  },
  dangerous: { borderColor: alpha(colors.danger, 0.4) },
  head: { flexDirection: 'row', gap: space.sm - 2 },
  headIcon: { marginTop: 2 },
  note: { flexDirection: 'row', gap: space.sm - 2 },
  noteIcon: { marginTop: 1 },
  spinner: { width: 14, height: 14, transform: [{ scale: 0.7 }] },
  buttons: { flexDirection: 'row', gap: space.sm, paddingTop: space.xs },
  waiting: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  waitingText: { flexShrink: 1 },
  done: { flexDirection: 'row', gap: space.sm - 2, paddingTop: space.xs },
  open: { flexShrink: 1, marginLeft: space.xs },
});
