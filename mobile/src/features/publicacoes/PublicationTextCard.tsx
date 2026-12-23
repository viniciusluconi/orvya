import { useState } from 'react';
import { Pressable, StyleSheet, Switch, View } from 'react-native';
import { Button, IconButton } from '@/components/Button';
import { Card, Details, type Detail } from '@/components/Card';
import { Chevron } from '@/components/Chevron';
import { GlassPressable } from '@/components/Glass';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { dateTime } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import { activityColors, alpha, colors, hairline, radius, size, space } from '@/theme';
import { processNumber, publicationDate } from './rules';
import type { HighlightKind, TextBlock } from './text';
import type { PublicationDetail } from './types';
import { useCopy } from './useCopy';

// O cartão do texto se divide em três, para cada linha do texto ser um item da lista da tela: um diário de dezenas de
// páginas só desenha o que está à vista.

/** De onde a publicação veio. Outros valores são internos e não aparecem. */
const SOURCES: Record<string, string> = {
  DJEN: 'Recebida automaticamente',
  IMPORT: 'Adicionada manualmente',
};

/** Alto do cartão: o título, os dados da publicação e a chave dos destaques. */
export function TextCardTop({
  publication: p,
  text,
  found,
  marks,
  onMarks,
  onSkip,
}: {
  publication: PublicationDetail;
  text: string;
  /** Destaques que existem no texto, ligados ou não. */
  found: { deadline: boolean; date: boolean };
  marks: boolean;
  onMarks: (value: boolean) => void;
  /** Nos textos longos, leva ao que vem depois deles. */
  onSkip?: () => void;
}) {
  const copy = useCopy();
  return (
    <Card
      title="Texto da publicação"
      action={
        !!text && (
          <IconButton
            icon="copy"
            label="Copiar texto"
            iconSize={18}
            onPress={() => void copy(text, 'Texto da publicação copiado.')}
          />
        )
      }
      style={styles.top}
    >
      <PublicationFacts publication={p} />
      {(found.deadline || found.date) && (
        <View style={styles.marks}>
          <Switch
            accessibilityLabel="Destacar prazos e datas"
            value={marks}
            onValueChange={(value) => {
              haptics.selection();
              onMarks(value);
            }}
            trackColor={{ true: colors.primary, false: colors.border }}
            ios_backgroundColor={colors.border}
            style={styles.switch}
          />
          <Text style={styles.marksLabel}>Destacar prazos e datas</Text>
          {marks && (
            <View style={styles.legend} aria-hidden>
              {found.deadline && <Legend kind="deadline">Prazos</Legend>}
              {found.date && <Legend kind="date">Datas</Legend>}
            </View>
          )}
        </View>
      )}
      {onSkip && (
        <Button
          title="Ir para o processo e as atividades"
          icon="arrow-down"
          variant="link"
          size="sm"
          onPress={onSkip}
          style={styles.skip}
        />
      )}
      {!text && <Text tone="muted">Conteúdo da publicação não informado.</Text>}
    </Card>
  );
}

/** A data, com o nome certo dela, e os demais dados ao tocar: o diário e o número já estão no alto da tela. */
function PublicationFacts({ publication: p }: { publication: PublicationDetail }) {
  const copy = useCopy();
  const [open, setOpen] = useState(false);
  const number = processNumber(p);
  const dateLabel = p.source === 'DJEN' ? 'Disponibilizada em' : 'Data da publicação';
  const items: Detail[] = [
    { label: 'Diário', value: p.journal },
    {
      label: 'Número do processo',
      value: number && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Copiar número do processo ${number}`}
          hitSlop={8}
          onPress={() => void copy(number, 'Número do processo copiado.')}
          style={styles.number}
        >
          <Text>{number}</Text>
          <Icon name="copy" size={14} color={colors.muted} />
        </Pressable>
      ),
    },
    { label: 'Origem', value: SOURCES[p.source], hidden: !SOURCES[p.source] },
    {
      label: 'Nome acompanhado',
      value: [p.search?.name, p.search?.oabNumber && `OAB/${p.search.oabUf ?? ''} ${p.search.oabNumber}`]
        .filter(Boolean)
        .join(' · '),
      hidden: !p.search,
    },
    { label: 'Recebida em', value: dateTime(p.createdAt) },
    {
      label: p.status === 'ASSIGNED' ? 'Concluída por' : 'Dispensada por',
      value: `${p.treatedByName} em ${dateTime(p.treatedAt)}`,
      hidden: p.status === 'RECEIVED' || !p.treatedByName || !p.treatedAt,
    },
  ];
  return (
    <View style={styles.facts}>
      <View style={styles.factsLine}>
        <Text tone="muted" style={styles.factsDate}>
          {`${dateLabel} ${publicationDate(p)}`}
        </Text>
        <GlassPressable
          height={32}
          accessibilityRole="button"
          accessibilityLabel="Detalhes da publicação"
          accessibilityState={{ expanded: open }}
          hitSlop={6}
          onPress={() => setOpen(!open)}
          contentStyle={styles.details}
        >
          <Text tone="primary">Detalhes</Text>
          <Chevron open={open} color={colors.primary} />
        </GlassPressable>
      </View>
      {open && <Details items={items} />}
    </View>
  );
}

function Legend({ kind, children }: { kind: 'deadline' | 'date'; children: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.swatch, kind === 'deadline' ? styles.deadlineSwatch : styles.dateSwatch]} />
      <Text variant="small" tone="muted">
        {children}
      </Text>
    </View>
  );
}

/** Uma linha do texto, com os destaques. */
export function ReadingText({ block, first }: { block: TextBlock; first: boolean }) {
  return (
    <Text variant="reading" selectable style={!first && ABOVE[block.above]}>
      {block.segments.map(({ text, kind }, index) =>
        kind ? (
          <Text key={index} variant="reading" style={MARKS[kind]}>
            {text}
          </Text>
        ) : (
          text
        ),
      )}
    </Text>
  );
}

/** Meio do cartão: uma linha do texto entre as bordas dele. */
export const TextCardLine = (props: { block: TextBlock; first: boolean }) => (
  <View style={styles.line}>
    <ReadingText {...props} />
  </View>
);

export const TextCardBottom = () => <View style={styles.bottom} />;

const DEADLINE = activityColors.DEADLINE;
const DATE = activityColors.TASK;

const styles = StyleSheet.create({
  top: {
    borderBottomWidth: 0,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    paddingBottom: space.md,
  },
  facts: { gap: space.lg },
  factsLine: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  factsDate: { flex: 1 },
  details: { flexDirection: 'row', gap: space.xs, paddingHorizontal: space.md },
  number: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  marks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.sm,
    rowGap: space.xs,
    marginTop: space.lg,
    paddingTop: space.md,
    borderTopWidth: hairline,
    borderTopColor: colors.border,
  },
  switch: { transform: [{ scale: 0.8 }], marginLeft: -space.xs },
  marksLabel: { flexGrow: 1, minHeight: size.touch / 2, textAlignVertical: 'center' },
  legend: { flexDirection: 'row', gap: space.md },
  skip: { alignSelf: 'flex-start', marginTop: space.sm },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2 },
  swatch: { width: 12, height: 12, borderRadius: 3 },
  deadlineSwatch: {
    backgroundColor: alpha(DEADLINE, 0.14),
    borderBottomWidth: 1.5,
    borderBottomColor: DEADLINE,
  },
  dateSwatch: { backgroundColor: alpha(DATE, 0.14) },
  line: {
    paddingHorizontal: space.xl,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: colors.border,
  },
  newLine: { marginTop: space.xs },
  newParagraph: { marginTop: space.lg },
  deadline: {
    backgroundColor: alpha(DEADLINE, 0.14),
    textDecorationLine: 'underline',
    textDecorationColor: DEADLINE,
  },
  date: { backgroundColor: alpha(DATE, 0.14) },
  match: { backgroundColor: colors.neutral },
  bottom: {
    height: space.xl,
    borderWidth: 1,
    borderTopWidth: 0,
    borderColor: colors.border,
    borderBottomLeftRadius: radius.card,
    borderBottomRightRadius: radius.card,
  },
});

const ABOVE = { piece: undefined, line: styles.newLine, blank: styles.newParagraph };
const MARKS: Record<HighlightKind, object> = {
  deadline: styles.deadline,
  date: styles.date,
  match: styles.match,
};
